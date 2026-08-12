// The ingestion orchestrator.
//
// Explicitly NOT a cron job / fixed-interval scheduler: there is no setInterval
// ticking on a clock and re-hitting BSE "just in case". Instead this is a single
// long-lived worker chain that reacts to its own completion events - as soon as a
// pull resolves (success or exhausted retries), it immediately starts the next
// logical pull. That keeps BSE traffic proportional to actual pull duration rather
// than to wall-clock time, and it's what lets requirement 2 (live screen updates)
// work without the frontend ever polling either.
//
// Every clients/trades pull goes through the staging -> validate -> atomic commit
// pipeline in staging.js, is guarded end-to-end by the single-sync mutex in
// syncLock.js, and is recorded (success or failure) in sync_runs via syncHistory.js.
import { db, runInTransaction } from './db.js';
import { broadcast } from './wsHub.js';
import {
  startClientsPull, startTradesPull, getPullStatus, getPullResult,
  fetchEmployees, fetchMappings,
} from './bseClient.js';
import { stageAndCommitClients, stageAndCommitTrades } from './staging.js';
import * as syncLock from './syncLock.js';
import { recordSyncRun } from './syncHistory.js';
import { hashPassword, DEFAULT_PASSWORD } from './auth.js';

const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MAX_RETRIES = Number(process.env.MAX_SYNC_RETRIES || 6);
const MAX_BACKOFF_MS = 30_000;

const getState = db.prepare('SELECT * FROM sync_state WHERE resource = ?');
const setState = db.prepare(`
  UPDATE sync_state SET status=@status, last_success_at=COALESCE(@last_success_at, last_success_at),
    last_attempt_at=@last_attempt_at, last_error=@last_error,
    consecutive_failures=@consecutive_failures, current_job_id=@current_job_id
  WHERE resource=@resource
`);

function updateState(resource, patch) {
  const current = getState.get(resource);
  const status = patch.status ?? current.status;
  setState.run({
    resource,
    status,
    last_success_at: patch.last_success_at ?? null,
    last_attempt_at: patch.last_attempt_at ?? current.last_attempt_at,
    last_error: patch.last_error ?? null,
    consecutive_failures: patch.consecutive_failures ?? current.consecutive_failures,
    current_job_id: patch.current_job_id ?? null,
  });
  if (status !== current.status) {
    broadcast({ type: 'sync:status', resource, status, at: now() });
  }
}

const upsertEmployee = db.prepare(`
  INSERT INTO employees (id, name, email, role, incentive_rate, synced_at)
  VALUES (@id,@name,@email,@role,@incentive_rate,@synced_at)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email, role=excluded.role,
    incentive_rate=excluded.incentive_rate, synced_at=excluded.synced_at
`);

const upsertMapping = db.prepare(`
  INSERT INTO mappings (employee_id, client_id, synced_at)
  VALUES (@employee_id,@client_id,@synced_at)
  ON CONFLICT(employee_id, client_id) DO UPDATE SET synced_at=excluded.synced_at
`);

const findCredential = db.prepare('SELECT 1 FROM credentials WHERE employee_id = ?');
const insertCredential = db.prepare('INSERT INTO credentials (employee_id, password_hash, created_at) VALUES (?, ?, ?)');

// Auto-provisions a login for any employee we haven't seen before, with a default
// password (documented in the README) - this is what lets JWT auth work against
// data that only ever originates from the internal-app feed, without a separate
// user-signup flow.
function ensureCredentials(employeeId) {
  if (findCredential.get(employeeId)) return;
  insertCredential.run(employeeId, hashPassword(DEFAULT_PASSWORD), now());
}

async function syncEmployeesAndMappings(trigger) {
  const startedAt = now();
  updateState('employees', { status: 'running', last_attempt_at: startedAt });
  updateState('mappings', { status: 'running', last_attempt_at: startedAt });
  try {
    const [employees, mappings] = await Promise.all([fetchEmployees(), fetchMappings()]);
    const ts = now();
    runInTransaction(() => {
      for (const e of employees) {
        upsertEmployee.run({ ...e, synced_at: ts });
        ensureCredentials(e.id);
      }
      for (const m of mappings) upsertMapping.run({ employee_id: m.employee_id, client_id: m.client_id, synced_at: ts });
    });
    updateState('employees', { status: 'completed', last_success_at: ts, consecutive_failures: 0 });
    updateState('mappings', { status: 'completed', last_success_at: ts, consecutive_failures: 0 });
    broadcast({ type: 'resource:updated', resource: 'employees', syncedAt: ts });
    broadcast({ type: 'resource:updated', resource: 'mappings', syncedAt: ts });
    recordSyncRun({
      resource: 'employees', trigger, status: 'success', startedAt, endedAt: ts,
      recordsProcessed: employees.length, recordsInserted: employees.length, recordsUpdated: 0,
    });
    recordSyncRun({
      resource: 'mappings', trigger, status: 'success', startedAt, endedAt: ts,
      recordsProcessed: mappings.length, recordsInserted: mappings.length, recordsUpdated: 0,
    });
  } catch (err) {
    const ts = now();
    updateState('employees', { status: 'failed', last_error: String(err) });
    updateState('mappings', { status: 'failed', last_error: String(err) });
    recordSyncRun({ resource: 'employees', trigger, status: 'failed', startedAt, endedAt: ts, failureReason: String(err) });
    recordSyncRun({ resource: 'mappings', trigger, status: 'failed', startedAt, endedAt: ts, failureReason: String(err) });
  }
}

/**
 * Runs one BSE pull (clients or trades) to completion: starts a job, polls for it,
 * and on success runs the result through the staging/validate/commit pipeline.
 * Retries (with exponential backoff) on mid-pull failure, HTTP errors, timeouts,
 * partial responses, and failed validation alike - up to MAX_RETRIES, after which
 * the resource is marked 'failed' for this cycle rather than retried forever, so a
 * chronically broken pull can't wedge the whole sync loop.
 */
async function pullAndIngest(resource, { start, stageAndCommit, pollIntervalMs, trigger }) {
  const startedAt = now();
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    attempt += 1;
    updateState(resource, { status: attempt === 1 ? 'running' : 'retrying', last_attempt_at: now() });
    try {
      const job = await start();
      updateState(resource, { current_job_id: job.id });

      let status = job;
      while (status.status === 'pending' || status.status === 'running') {
        await sleep(pollIntervalMs);
        status = await getPullStatus(job.id);
      }

      if (status.status !== 'succeeded') {
        throw new Error(status.error || 'BSE_PULL_FAILED: pull failed');
      }

      const result = await getPullResult(job.id);
      const commit = stageAndCommit(job.id, result.data, status.resultCount, now());

      if (!commit.committed) {
        throw new Error(commit.reason || 'STAGING_VALIDATION_FAILED');
      }

      const ts = now();
      updateState(resource, { status: 'completed', last_success_at: ts, consecutive_failures: 0, current_job_id: null });
      broadcast({ type: 'resource:updated', resource, syncedAt: ts, count: commit.processed });
      recordSyncRun({
        resource, trigger, status: 'success', startedAt, endedAt: ts, retryCount: attempt - 1,
        recordsProcessed: commit.processed, recordsInserted: commit.inserted, recordsUpdated: commit.updated, recordsFailed: 0,
      });
      return { ok: true };
    } catch (err) {
      if (attempt > MAX_RETRIES) {
        const ts = now();
        updateState(resource, { status: 'failed', last_error: String(err), current_job_id: null });
        recordSyncRun({
          resource, trigger, status: 'failed', startedAt, endedAt: ts, retryCount: attempt - 1,
          failureReason: String(err),
        });
        return { ok: false };
      }
      updateState(resource, { status: 'retrying', last_error: String(err), consecutive_failures: attempt });
      const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 5));
      await sleep(backoff);
      // loop -> next attempt starts a brand-new pull job (never assumes we can
      // "resume" a failed one, since BSE gives us no partial-result contract)
    }
  }
}

/** One full sync cycle: employees/mappings, then clients, then trades. */
async function runCycle(trigger, pollIntervalMs) {
  await syncEmployeesAndMappings(trigger);
  await pullAndIngest('clients', {
    start: () => startClientsPull(),
    stageAndCommit: (batchId, rows, expectedCount, ts) => stageAndCommitClients(batchId, rows, expectedCount, ts),
    pollIntervalMs,
    trigger,
  });
  await pullAndIngest('trades', {
    start: () => startTradesPull({}),
    stageAndCommit: (batchId, rows, expectedCount, ts) => stageAndCommitTrades(batchId, rows, expectedCount, ts),
    pollIntervalMs,
    trigger,
  });
}

let running = false;
let currentPollIntervalMs = 5000;

export function isRunning() { return running; }

export function getSyncStatus() {
  return {
    clients: getState.get('clients'),
    trades: getState.get('trades'),
    employees: getState.get('employees'),
    mappings: getState.get('mappings'),
    lockHeldBy: syncLock.isLocked() ? syncLock.lockedBy() : null,
  };
}

/**
 * Attempts to run a single sync cycle on demand (e.g. from the manual
 * POST /api/sync/trigger endpoint). Returns { started:false } immediately if a
 * sync (auto or manual) is already holding the lock - callers should map that to
 * HTTP 409. Otherwise the cycle runs in the background and this resolves once it
 * has *started* (lock acquired), not once it finishes.
 */
export function triggerManualSync() {
  if (!syncLock.tryAcquire('manual')) {
    return { started: false };
  }
  (async () => {
    try {
      await runCycle('manual', currentPollIntervalMs);
    } finally {
      syncLock.release();
    }
  })();
  return { started: true };
}

/**
 * The perpetual worker loop. Not a scheduler: each iteration begins the moment the
 * previous one finishes. Guarded by the same mutex as the manual trigger, so it
 * simply waits its turn if a manual sync is in progress, and vice versa.
 */
export async function startSyncLoop({ pullDelayHintMs } = {}) {
  if (running) return;
  running = true;
  currentPollIntervalMs = Math.max(500, Math.min(5000, (pullDelayHintMs || 10 * 60 * 1000) / 20));

  (async () => {
    while (running) {
      if (!syncLock.tryAcquire('auto')) {
        await sleep(1000); // a manual sync is running - wait and retry
        continue;
      }
      try {
        await runCycle('auto', currentPollIntervalMs);
      } finally {
        syncLock.release();
      }
      // loop immediately continues into the next cycle - no fixed delay inserted.
    }
  })();
}

export function stopSyncLoop() { running = false; }

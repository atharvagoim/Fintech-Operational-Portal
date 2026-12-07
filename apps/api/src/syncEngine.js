// The ingestion orchestrator. No cron job and no loop.
//
// tick() runs only when a signed-in browser asks for sync status. It
//   - starts a cycle only if the data is older than SYNC_MAX_AGE_MS (or someone
//     pressed "Trigger sync now"), so an idle or fresh portal costs BSE nothing;
//   - then does every step that is ready right now and returns.
// Clients and trades are independent, so their pulls run in parallel. While a
// pull is in flight, getSyncStatus() says when it is worth asking again
// (nextCheckInMs); otherwise it says null and the browser goes quiet.
//
// State lives in the database so any function instance can pick it up, and a
// lease on sync_control stops two instances working at once.
import crypto from 'node:crypto';
import { query, one, transaction } from './db.js';
import {
  startClientsPull, startTradesPull, getPullStatus, getPullResult,
  fetchEmployees, fetchMappings,
} from './bseClient.js';
import { stageAndCommitClients, stageAndCommitTrades, upsertRows } from './staging.js';
import { recordSyncRun } from './syncHistory.js';
import { hashPassword, DEFAULT_PASSWORD } from './auth.js';

const now = () => new Date().toISOString();

const MAX_AGE_MS = () => Number(process.env.SYNC_MAX_AGE_MS || 15 * 60 * 1000);
const MAX_RETRIES = () => Number(process.env.MAX_SYNC_RETRIES || 6);
const BACKOFF_BASE_MS = () => Number(process.env.SYNC_BACKOFF_BASE_MS ?? 1000);
const MAX_BACKOFF_MS = 30_000;
const MIN_CHECK_MS = 1000;
const MAX_CHECK_MS = 60_000;
// Longer than a function can run (vercel.json maxDuration), so a lease is only
// reclaimed from an instance that is really gone.
const LEASE_MS = 65_000;

const PULLS = {
  clients: { start: () => startClientsPull(), commit: stageAndCommitClients },
  trades: { start: () => startTradesPull({}), commit: stageAndCommitTrades },
};

async function updateState(resource, patch) {
  const columns = Object.keys(patch);
  await query(
    `UPDATE sync_state SET ${columns.map((c) => `${c} = @${c}`).join(', ')} WHERE resource = @resource`,
    { ...patch, resource },
  );
}

// Creates a login (default password) for any employee not seen before.
async function ensureCredentials(db, employees) {
  const known = new Set((await db.query('SELECT employee_id FROM credentials')).map((r) => r.employee_id));
  for (const { id } of employees) {
    if (known.has(id)) continue;
    await db.query(
      'INSERT INTO credentials (employee_id, password_hash, created_at) VALUES ($1,$2,$3) ON CONFLICT (employee_id) DO NOTHING',
      [id, hashPassword(DEFAULT_PASSWORD), now()],
    );
  }
}

async function recordSuccess(resource, trigger, startedAt, outcome, retryCount = 0) {
  const ts = now();
  await updateState(resource, {
    status: 'completed', pending: false, current_job_id: null, last_error: null,
    consecutive_failures: 0, last_success_at: ts,
    // Browsers refetch only when this moves.
    ...(outcome.inserted + outcome.updated > 0 ? { last_changed_at: ts } : {}),
  });
  await recordSyncRun({
    resource, trigger, status: 'success', startedAt, endedAt: ts, retryCount,
    recordsProcessed: outcome.processed, recordsInserted: outcome.inserted, recordsUpdated: outcome.updated,
  });
}

export async function syncEmployeesAndMappings(trigger) {
  const startedAt = now();
  const resources = ['employees', 'mappings'];
  for (const r of resources) await updateState(r, { status: 'running', last_attempt_at: startedAt });
  try {
    const [employees, mappings] = await Promise.all([fetchEmployees(), fetchMappings()]);
    const counts = await transaction(async (db) => {
      const ts = now();
      const e = await upsertRows(db, 'employees', {
        id: 'text', name: 'text', email: 'text', role: 'text', incentive_rate: 'double precision',
      }, employees, ts);
      const m = await upsertRows(db, 'mappings', { employee_id: 'text', client_id: 'text' }, mappings, ts, ['employee_id', 'client_id']);
      await ensureCredentials(db, employees);
      return { employees: { ...e, processed: employees.length }, mappings: { ...m, processed: mappings.length } };
    });
    for (const r of resources) await recordSuccess(r, trigger, startedAt, counts[r]);
  } catch (err) {
    const ts = now();
    for (const r of resources) {
      await updateState(r, { status: 'failed', last_error: String(err) });
      await recordSyncRun({ resource: r, trigger, status: 'failed', startedAt, endedAt: ts, failureReason: String(err) });
    }
  }
}

/** Moves one pull forward as far as it can right now: start, check, or commit. */
async function advancePull(resource, trigger) {
  const state = await one('SELECT * FROM sync_state WHERE resource = $1', [resource]);
  if (!state.pending || Date.now() < Number(state.check_after)) return;

  const { start, commit } = PULLS[resource];
  const startedAt = state.job_started_at ?? now();
  let { attempt, current_job_id: jobId } = state;

  try {
    let job;
    if (jobId) {
      job = await getPullStatus(jobId);
    } else {
      attempt += 1;
      await updateState(resource, {
        status: attempt === 1 ? 'running' : 'retrying', attempt, last_attempt_at: now(), job_started_at: startedAt,
      });
      job = await start();
      jobId = job.id;
    }

    if (job.status === 'pending' || job.status === 'running') {
      // Come back when the job is due; if it is overdue, shortly.
      const dueAt = job.createdAt && job.delayMs ? Date.parse(job.createdAt) + job.delayMs : 0;
      await updateState(resource, { current_job_id: jobId, check_after: Math.max(dueAt, Date.now()) });
      return;
    }
    if (job.status !== 'succeeded') throw new Error(job.error || 'BSE_PULL_FAILED: pull failed');

    const result = await getPullResult(jobId);
    const outcome = await commit(result.data, job.resultCount, now());
    if (!outcome.committed) throw new Error(outcome.reason || 'STAGING_VALIDATION_FAILED');
    await recordSuccess(resource, trigger, startedAt, outcome, attempt - 1);
  } catch (err) {
    if (attempt > MAX_RETRIES()) {
      await updateState(resource, { status: 'failed', pending: false, current_job_id: null, last_error: String(err) });
      await recordSyncRun({
        resource, trigger, status: 'failed', startedAt, endedAt: now(), retryCount: attempt - 1, failureReason: String(err),
      });
      return;
    }
    // A retry always starts a new job: BSE has no partial-result contract.
    await updateState(resource, {
      status: 'retrying', current_job_id: null, last_error: String(err), consecutive_failures: attempt,
      check_after: Date.now() + Math.min(MAX_BACKOFF_MS, BACKOFF_BASE_MS() * 2 ** Math.min(attempt, 5)),
    });
  }
}

const RESET_PULLS = `
  UPDATE sync_state SET pending = TRUE, attempt = 0, current_job_id = NULL, job_started_at = NULL, check_after = 0
  WHERE resource IN ('clients', 'trades')
`;

async function beginCycle(trigger) {
  await query(RESET_PULLS);
  await syncEmployeesAndMappings(trigger);
}

/**
 * Does whatever work is due. Returns { ran:false } when there is none: data is
 * fresh, sync is paused, or another instance is already on it.
 */
export async function tick() {
  const token = crypto.randomUUID();
  const control = await one(`
    UPDATE sync_control SET lock_token = $1, locked_until = $2
    WHERE id = 1 AND locked_until < $3
      AND (cycle_trigger IS NOT NULL OR (NOT paused AND last_finished_at <= $4))
    RETURNING *
  `, [token, Date.now() + LEASE_MS, Date.now(), Date.now() - MAX_AGE_MS()]);
  if (!control) return { ran: false };

  let trigger = control.cycle_trigger;
  try {
    // A manual trigger only queues the cycle; `attempt` shows it has not begun.
    const queued = trigger && !(await one("SELECT 1 FROM sync_state WHERE resource = 'clients' AND (attempt > 0 OR NOT pending)"));
    if (!trigger) trigger = 'auto';
    if (!control.cycle_trigger || queued) {
      await query('UPDATE sync_control SET cycle_trigger = $1 WHERE id = 1', [trigger]);
      await beginCycle(trigger);
    }
    await Promise.all(Object.keys(PULLS).map((resource) => advancePull(resource, trigger)));
    if (!(await one('SELECT 1 FROM sync_state WHERE pending LIMIT 1'))) {
      await query('UPDATE sync_control SET cycle_trigger = NULL, last_finished_at = $1 WHERE id = 1', [Date.now()]);
    }
  } finally {
    await query('UPDATE sync_control SET lock_token = NULL, locked_until = 0 WHERE id = 1 AND lock_token = $1', [token]);
  }
  return { ran: true };
}

/** Queues a cycle regardless of freshness. { started:false } if one is running. */
export async function triggerManualSync() {
  // One transaction: a concurrent tick must never see the cycle without its pulls.
  return transaction(async (db) => {
    const row = await db.one(`
      UPDATE sync_control SET cycle_trigger = 'manual'
      WHERE id = 1 AND cycle_trigger IS NULL AND locked_until < $1
      RETURNING id
    `, [Date.now()]);
    if (!row) return { started: false };
    await db.query(RESET_PULLS);
    return { started: true };
  });
}

export const pauseSync = () => query('UPDATE sync_control SET paused = TRUE WHERE id = 1');
export const resumeSync = () => query('UPDATE sync_control SET paused = FALSE WHERE id = 1');

export async function isRunning() {
  return !(await one('SELECT paused FROM sync_control WHERE id = 1')).paused;
}

export function shapeSyncStatus(rows, control) {
  const byResource = Object.fromEntries(rows.map((r) => [r.resource, r]));

  let nextCheckInMs = null;
  if (control.cycle_trigger) {
    const due = rows.filter((r) => r.pending).map((r) => Number(r.check_after) - Date.now());
    nextCheckInMs = Math.min(MAX_CHECK_MS, Math.max(MIN_CHECK_MS, due.length ? Math.min(...due) : 0));
  }

  return {
    clients: byResource.clients,
    trades: byResource.trades,
    employees: byResource.employees,
    mappings: byResource.mappings,
    lockHeldBy: control.cycle_trigger,
    nextCheckInMs,
  };
}

export async function getSyncStatus() {
  const [rows, control] = await Promise.all([
    query('SELECT * FROM sync_state'),
    one('SELECT * FROM sync_control WHERE id = 1'),
  ]);
  return shapeSyncStatus(rows, control);
}

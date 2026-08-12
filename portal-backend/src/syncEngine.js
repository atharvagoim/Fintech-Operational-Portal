// The ingestion orchestrator.
//
// Explicitly NOT a cron job / fixed-interval scheduler: there is no setInterval
// ticking on a clock and re-hitting BSE "just in case". Instead this is a single
// long-lived worker chain that reacts to its own completion events - as soon as a
// pull resolves (success or exhausted retries), it immediately starts the next
// logical pull. That keeps BSE traffic proportional to actual pull duration rather
// than to wall-clock time, and it's what lets requirement 2 (live screen updates)
// work without the frontend ever polling either.
import { db } from './db.js';
import { broadcast } from './wsHub.js';
import {
  startClientsPull, startTradesPull, getPullStatus, getPullResult,
  fetchEmployees, fetchMappings,
} from './bseClient.js';

const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const getState = db.prepare('SELECT * FROM sync_state WHERE resource = ?');
const setState = db.prepare(`
  UPDATE sync_state SET status=@status, last_success_at=COALESCE(@last_success_at, last_success_at),
    last_attempt_at=@last_attempt_at, last_error=@last_error,
    consecutive_failures=@consecutive_failures, current_job_id=@current_job_id
  WHERE resource=@resource
`);

function updateState(resource, patch) {
  const current = getState.get(resource);
  setState.run({
    resource,
    status: patch.status ?? current.status,
    last_success_at: patch.last_success_at ?? null,
    last_attempt_at: patch.last_attempt_at ?? current.last_attempt_at,
    last_error: patch.last_error ?? null,
    consecutive_failures: patch.consecutive_failures ?? current.consecutive_failures,
    current_job_id: patch.current_job_id ?? null,
  });
}

const upsertClient = db.prepare(`
  INSERT INTO clients (id, name, pan, segment, city, created_at, synced_at)
  VALUES (@id,@name,@pan,@segment,@city,@created_at,@synced_at)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, pan=excluded.pan, segment=excluded.segment,
    city=excluded.city, created_at=excluded.created_at, synced_at=excluded.synced_at
`);

const upsertTrade = db.prepare(`
  INSERT INTO trades (id, client_id, symbol, side, quantity, price, brokerage, trade_date, synced_at)
  VALUES (@id,@client_id,@symbol,@side,@quantity,@price,@brokerage,@trade_date,@synced_at)
  ON CONFLICT(id) DO UPDATE SET client_id=excluded.client_id, symbol=excluded.symbol, side=excluded.side,
    quantity=excluded.quantity, price=excluded.price, brokerage=excluded.brokerage,
    trade_date=excluded.trade_date, synced_at=excluded.synced_at
`);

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

// Idempotent by design: upserts key off BSE's own stable ids, so re-ingesting the
// same (or overlapping) data after a retry can never create duplicates - a retried
// pull that partially succeeded before just overwrites the same rows with the same
// values, and a full re-pull safely reconciles the whole table in one transaction.
function ingestClients(rows) {
  const ts = now();
  const tx = db.transaction((items) => {
    for (const c of items) upsertClient.run({ ...c, synced_at: ts });
  });
  tx(rows);
}

function ingestTrades(rows) {
  const ts = now();
  const tx = db.transaction((items) => {
    for (const t of items) upsertTrade.run({ ...t, synced_at: ts });
  });
  tx(rows);
}

async function syncEmployeesAndMappings() {
  updateState('employees', { status: 'pulling', last_attempt_at: now() });
  updateState('mappings', { status: 'pulling', last_attempt_at: now() });
  try {
    const [employees, mappings] = await Promise.all([fetchEmployees(), fetchMappings()]);
    const ts = now();
    const tx = db.transaction(() => {
      for (const e of employees) upsertEmployee.run({ ...e, synced_at: ts });
      for (const m of mappings) upsertMapping.run({ employee_id: m.employee_id, client_id: m.client_id, synced_at: ts });
    });
    tx();
    updateState('employees', { status: 'idle', last_success_at: ts, consecutive_failures: 0 });
    updateState('mappings', { status: 'idle', last_success_at: ts, consecutive_failures: 0 });
    broadcast({ type: 'resource:updated', resource: 'employees', syncedAt: ts });
    broadcast({ type: 'resource:updated', resource: 'mappings', syncedAt: ts });
  } catch (err) {
    updateState('employees', { status: 'error', last_error: String(err) });
    updateState('mappings', { status: 'error', last_error: String(err) });
  }
}

const MAX_BACKOFF_MS = 30_000;

/**
 * Runs one BSE pull (clients or trades) to completion, retrying on mid-pull failure
 * with exponential backoff, and ingests the result idempotently on success.
 */
async function pullAndIngest(resource, { start, ingest, pollIntervalMs }) {
  let attempt = 0;
  // Keep retrying until it succeeds - the caller only needs to know when the
  // resource is fresh, so failures are invisible to end users other than a
  // slightly staler "as of" timestamp on the read-only screens.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    attempt += 1;
    updateState(resource, { status: 'pulling', last_attempt_at: now() });
    try {
      const job = await start();
      updateState(resource, { current_job_id: job.id });

      let status = job;
      while (status.status === 'pending' || status.status === 'running') {
        await sleep(pollIntervalMs);
        status = await getPullStatus(job.id);
      }

      if (status.status === 'succeeded') {
        const result = await getPullResult(job.id);
        ingest(result.data);
        const ts = now();
        updateState(resource, { status: 'idle', last_success_at: ts, consecutive_failures: 0, current_job_id: null });
        broadcast({ type: 'resource:updated', resource, syncedAt: ts, count: result.data.length });
        return;
      }

      // status.status === 'failed' -> BSE's simulated mid-pull failure. Retry.
      throw new Error(status.error || 'pull failed');
    } catch (err) {
      const current = getState.get(resource);
      const failures = (current.consecutive_failures || 0) + 1;
      updateState(resource, { status: 'retrying', last_error: String(err), consecutive_failures: failures });
      const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failures, 5));
      await sleep(backoff);
      // loop -> next attempt starts a brand-new pull job (never assumes we can
      // "resume" a failed one, since BSE gives us no partial-result contract)
    }
  }
}

let running = false;

export function isRunning() { return running; }

export function getSyncStatus() {
  return {
    clients: getState.get('clients'),
    trades: getState.get('trades'),
    employees: getState.get('employees'),
    mappings: getState.get('mappings'),
  };
}

/**
 * The perpetual worker loop. Not a scheduler: each iteration begins the moment the
 * previous one finishes. Employees/mappings (cheap & reliable) refresh every cycle;
 * clients and trades each go through the full pull/poll/retry/ingest pipeline.
 */
export async function startSyncLoop({ pullDelayHintMs } = {}) {
  if (running) return;
  running = true;
  const pollIntervalMs = Math.max(500, Math.min(5000, (pullDelayHintMs || 10 * 60 * 1000) / 20));

  (async () => {
    while (running) {
      await syncEmployeesAndMappings();
      await pullAndIngest('clients', { start: () => startClientsPull(), ingest: ingestClients, pollIntervalMs });
      await pullAndIngest('trades', { start: () => startTradesPull({}), ingest: ingestTrades, pollIntervalMs });
      // loop immediately continues into the next cycle - no fixed delay inserted.
    }
  })();
}

export function stopSyncLoop() { running = false; }

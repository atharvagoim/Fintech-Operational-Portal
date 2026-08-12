// Simulates the real BSE feed's behaviour: a pull takes 5-10 minutes (configurable),
// and about 20% of pulls fail partway through and must be retried by the caller.
// Because the underlying network kills any single HTTP request after 30s, pulls are
// modelled as async jobs: POST /bse/pulls/* returns immediately with a job id, and the
// caller polls GET /bse/pulls/:id (a cheap, fast call) until the job is done.
import { nanoid } from 'nanoid';
import { db } from './db.js';

const DEFAULT_DELAY_MS = Number(process.env.MOCK_PULL_DELAY_MS || 10 * 60 * 1000); // 10 min
const FAILURE_RATE = Number(process.env.MOCK_FAILURE_RATE ?? 0.2);

// In-memory job table. A restart loses in-flight jobs, which is realistic for a
// "mock external vendor" - the real BSE API would behave the same way from our POV.
const jobs = new Map();

function computeClients() {
  return db.prepare('SELECT * FROM clients ORDER BY id').all();
}

function computeTrades({ clientId, dateFrom, dateTo } = {}) {
  const clauses = [];
  const params = {};
  if (clientId) { clauses.push('client_id = @clientId'); params.clientId = clientId; }
  if (dateFrom) { clauses.push('trade_date >= @dateFrom'); params.dateFrom = dateFrom; }
  if (dateTo) { clauses.push('trade_date <= @dateTo'); params.dateTo = dateTo; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM trades ${where} ORDER BY trade_date`).all(params);
}

/**
 * Starts a pull job. Returns the job record immediately (job is 'pending').
 * The job transitions pending -> running -> succeeded|failed on its own clock,
 * with a random failure point injected roughly FAILURE_RATE of the time.
 */
export function startPull(type, params = {}, opts = {}) {
  const id = nanoid(10);
  const delayMs = Math.max(1, Number(opts.delayMs) || DEFAULT_DELAY_MS);
  const willFail = Math.random() < FAILURE_RATE;
  // If it's going to fail, fail at a random point between 20%-90% of the way through
  // ("mid-pull"), so retries have to cope with genuinely partial work.
  const failAtMs = willFail ? delayMs * (0.2 + Math.random() * 0.7) : null;

  const job = {
    id,
    type,
    params,
    status: 'pending',
    progress: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    error: null,
    resultCount: null,
    delayMs,
  };
  jobs.set(id, job);

  job.status = 'running';

  const startedAt = Date.now();
  const tick = () => {
    const current = jobs.get(id);
    if (!current || current.status !== 'running') return; // job was cancelled/gone
    const elapsed = Date.now() - startedAt;

    if (failAtMs !== null && elapsed >= failAtMs) {
      current.status = 'failed';
      current.error = 'BSE_MID_PULL_FAILURE: connection reset by exchange gateway partway through pull';
      current.progress = Math.round((failAtMs / delayMs) * 100);
      current.updatedAt = new Date().toISOString();
      return;
    }

    if (elapsed >= delayMs) {
      current.status = 'succeeded';
      current.progress = 100;
      current.updatedAt = new Date().toISOString();
      current.resultCount = current.type === 'clients'
        ? computeClients().length
        : computeTrades(current.params).length;
      return;
    }

    current.progress = Math.min(99, Math.round((elapsed / delayMs) * 100));
    current.updatedAt = new Date().toISOString();
    setTimeout(tick, Math.min(1000, delayMs / 20));
  };
  setTimeout(tick, Math.min(1000, delayMs / 20));

  return job;
}

export function getJob(id) {
  return jobs.get(id) || null;
}

export function getJobResult(id) {
  const job = jobs.get(id);
  if (!job) return { error: 'NOT_FOUND' };
  if (job.status !== 'succeeded') return { error: 'NOT_READY', status: job.status };
  const data = job.type === 'clients' ? computeClients() : computeTrades(job.params);
  return { data };
}

export const config = { DEFAULT_DELAY_MS, FAILURE_RATE };

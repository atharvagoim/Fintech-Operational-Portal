// A BSE pull takes minutes, far longer than one HTTP request, so it is modelled
// as an async job: start it, poll it, fetch the result. Serverless instances
// share no memory, so the job id itself carries everything about the job and
// status is derived from the clock.
const MAX_DELAY_MS = 60 * 60 * 1000;

export const ALL_FAILURE_MODES = ['mid_pull', 'timeout', 'http500', 'connection_drop', 'partial_response', 'corrupted_payload'];

export function getConfig() {
  const enabled = (process.env.MOCK_FAILURE_MODES || ALL_FAILURE_MODES.join(','))
    .split(',')
    .map((m) => m.trim())
    .filter((m) => ALL_FAILURE_MODES.includes(m));
  return {
    DEFAULT_DELAY_MS: Number(process.env.MOCK_PULL_DELAY_MS || 10 * 60 * 1000),
    FAILURE_RATE: Number(process.env.MOCK_FAILURE_RATE ?? 0.2),
    FAILURE_MODES: enabled.length ? enabled : ALL_FAILURE_MODES,
  };
}

export function startPull(type, params = {}, opts = {}) {
  const config = getConfig();
  const delayMs = Math.min(MAX_DELAY_MS, Math.max(1, Number(opts.delayMs) || config.DEFAULT_DELAY_MS));
  const failureMode = Math.random() < config.FAILURE_RATE
    ? config.FAILURE_MODES[Math.floor(Math.random() * config.FAILURE_MODES.length)]
    : null;
  const record = {
    t: type,
    p: params,
    c: Date.now(),
    d: delayMs,
    f: failureMode,
    // mid_pull fails somewhere 20%-90% of the way through.
    x: failureMode === 'mid_pull' ? Math.round(delayMs * (0.2 + Math.random() * 0.7)) : null,
    n: Math.random().toString(36).slice(2, 8),
  };
  return getJob(Buffer.from(JSON.stringify(record)).toString('base64url'));
}

export function getJob(id) {
  let record;
  try {
    record = JSON.parse(Buffer.from(id, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!['clients', 'trades'].includes(record?.t) || !Number.isFinite(record.c) || !(record.d > 0)) return null;

  const elapsed = Date.now() - record.c;
  let status = 'running';
  let error = null;
  let progress = Math.min(99, Math.round((elapsed / record.d) * 100));
  if (record.x !== null && elapsed >= record.x) {
    status = 'failed';
    error = 'BSE_MID_PULL_FAILURE: connection reset by exchange gateway partway through pull';
    progress = Math.round((record.x / record.d) * 100);
  } else if (elapsed >= record.d) {
    status = 'succeeded';
    progress = 100;
  }

  return {
    id,
    type: record.t,
    params: record.p || {},
    status,
    progress,
    createdAt: new Date(record.c).toISOString(),
    error,
    delayMs: record.d,
    failureMode: record.f,
  };
}

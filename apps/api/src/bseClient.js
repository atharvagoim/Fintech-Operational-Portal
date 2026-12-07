// Thin client for the BSE feed and the internal-app endpoints. Every call is
// short; the slow part (the pull itself) never blocks a request.
const CALL_TIMEOUT_MS = 15000;

// Defaults to the bundled mock, served by this same deployment.
function baseUrl() {
  if (process.env.BSE_API_URL) return process.env.BSE_API_URL.replace(/\/$/, '');
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (host) return `https://${host}/api/mock-bse`;
  return `http://localhost:${process.env.PORT || 4000}/api/mock-bse`;
}

async function call(path, opts = {}) {
  const url = `${baseUrl()}${path}`;
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

export const startClientsPull = () => call('/bse/pulls/clients', { method: 'POST' });

export const startTradesPull = (params = {}) => call('/bse/pulls/trades', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(params),
});

export const getPullStatus = (jobId) => call(`/bse/pulls/${jobId}`);
export const getPullResult = (jobId) => call(`/bse/pulls/${jobId}/result`);
export const fetchEmployees = async () => (await call('/internal/employees')).data;
export const fetchMappings = async () => (await call('/internal/mappings')).data;

/** Non-throwing reachability check for the System Status screen. */
export async function pingBse() {
  const startedAt = Date.now();
  try {
    const body = await call('/health');
    return { reachable: true, latencyMs: Date.now() - startedAt, ...body };
  } catch (err) {
    return { reachable: false, latencyMs: Date.now() - startedAt, error: String(err) };
  }
}

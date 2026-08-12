// Thin client for the BSE mock API and the internal-app endpoints.
// Every call here is short (status polls, starts, small internal fetches) - well
// under the 30s network timeout. The only "slow" thing (the pull itself) never
// blocks an HTTP request; we poll for it instead.
import fetch from 'node-fetch';

const BSE_API_URL = process.env.BSE_API_URL || 'http://localhost:4001';
const CALL_TIMEOUT_MS = 15000;

async function callWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    if (!res.ok && res.status !== 202 && res.status !== 409) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return res;
  } finally {
    clearTimeout(t);
  }
}

export async function startClientsPull() {
  const res = await callWithTimeout(`${BSE_API_URL}/bse/pulls/clients`, { method: 'POST' });
  return res.json();
}

export async function startTradesPull(params = {}) {
  const res = await callWithTimeout(`${BSE_API_URL}/bse/pulls/trades`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return res.json();
}

export async function getPullStatus(jobId) {
  const res = await callWithTimeout(`${BSE_API_URL}/bse/pulls/${jobId}`);
  return res.json();
}

export async function getPullResult(jobId) {
  const res = await callWithTimeout(`${BSE_API_URL}/bse/pulls/${jobId}/result`);
  return res.json();
}

export async function fetchEmployees() {
  const res = await callWithTimeout(`${BSE_API_URL}/internal/employees`);
  return (await res.json()).data;
}

export async function fetchMappings() {
  const res = await callWithTimeout(`${BSE_API_URL}/internal/mappings`);
  return (await res.json()).data;
}

/** Used by the System Status screen - a quick, non-throwing reachability check. */
export async function pingBse() {
  const startedAt = Date.now();
  try {
    const res = await callWithTimeout(`${BSE_API_URL}/health`);
    const body = await res.json();
    return { reachable: true, latencyMs: Date.now() - startedAt, ...body };
  } catch (err) {
    return { reachable: false, latencyMs: Date.now() - startedAt, error: String(err) };
  }
}

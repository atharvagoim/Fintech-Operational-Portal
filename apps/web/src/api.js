// Same origin in production (Vercel) and in dev (Vite proxy).
const API_URL = import.meta.env.VITE_API_URL || '';

let authToken = null;
let onUnauthorized = null;

export function setToken(token) {
  authToken = token;
}

export function getToken() {
  return authToken;
}

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

function toQueryString(params = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ).toString();
  return qs ? `?${qs}` : '';
}

async function request(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (opts.body) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_URL}${path}`, { ...opts, headers });

  if (res.status === 401) {
    onUnauthorized?.();
    throw new Error('Session expired - please log in again.');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.message || body.error || `API error ${res.status} on ${path}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return res.json();
}

const get = (path) => request(path);
const post = (path, body) => request(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined });

export const api = {
  // Auth
  login: (employeeId, password) => post('/api/auth/login', { employeeId, password }),
  me: () => get('/api/auth/me'),

  // Paginated + searchable lists
  clients: (params = {}) => get(`/api/clients${toQueryString(params)}`),
  trades: (params = {}) => get(`/api/trades${toQueryString(params)}`),
  employees: (params = {}) => get(`/api/employees${toQueryString(params)}`),

  // Management-only company-wide views
  mappings: () => get('/api/mappings'),
  system: () => get('/api/system'),

  // Identity-scoped (no employeeId param - server reads it from the JWT)
  myClients: () => get('/api/my-clients'),
  myTrades: (params = {}) => get(`/api/my-trades${toQueryString(params)}`),
  myIncentives: () => get('/api/my-incentives'),
  incentives: (params = {}) => get(`/api/incentives${toQueryString(params)}`),
  profile: () => get('/api/profile'),

  // Dashboard (payload shape depends on the caller's role - see app.js)
  dashboard: () => get('/api/dashboard'),

  // Live BSE market data (via the portal server; nothing here polls)
  quote: (symbol) => get(`/api/market/quote/${encodeURIComponent(symbol)}`),
  priceHistory: (symbol) => get(`/api/market/history/${encodeURIComponent(symbol)}`),
  announcements: (symbol) => get(`/api/market/announcements/${encodeURIComponent(symbol)}`),
  movers: (params) => get(`/api/market/movers${toQueryString(params)}`),

  // Sync status/administration
  syncStatus: () => get('/api/sync-status'),
  syncHistory: (params = {}) => get(`/api/sync/history${toQueryString(params)}`),
  syncMetrics: () => get('/api/sync/metrics'),
  triggerSync: () => post('/api/sync/trigger'),
  pauseSync: () => post('/api/sync/pause'),
  resumeSync: () => post('/api/sync/resume'),
};

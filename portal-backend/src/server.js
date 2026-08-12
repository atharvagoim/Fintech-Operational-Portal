import express from 'express';
import cors from 'cors';
import http from 'node:http';
import { db } from './db.js';
import { initWsHub } from './wsHub.js';
import { startSyncLoop, stopSyncLoop, getSyncStatus, triggerManualSync } from './syncEngine.js';
import { computeAllIncentives, computeIncentiveFor } from './incentives.js';
import { login, requireAuth, requireRole } from './auth.js';
import { parsePagination, paginatedResponse } from './pagination.js';
import { getSyncHistory, getSyncMetrics } from './syncHistory.js';
import { getDashboardSummary } from './dashboard.js';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 4000;
const PULL_DELAY_HINT_MS = Number(process.env.MOCK_PULL_DELAY_HINT_MS || 10 * 60 * 1000);

app.get('/api/health', (req, res) => res.json({ ok: true }));

// ---- Auth ----
// No employeeId query params anywhere below this point: every protected route
// reads the caller's identity (and role) from the verified JWT, via req.user.
app.post('/api/auth/login', (req, res) => {
  const { employeeId, password } = req.body || {};
  if (!employeeId || !password) return res.status(400).json({ error: 'employeeId and password are required' });
  const result = login(employeeId, password);
  if (result.error) return res.status(401).json({ error: result.error, message: 'Invalid employee id or password' });
  res.json(result);
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));

// Everything below requires a valid JWT.
app.use('/api', requireAuth);

// ---- Read APIs: every one of these reads only from the local SQLite replica,
// never live from BSE. That's what keeps them fast and available even if BSE
// is completely down - they only ever reflect "as of last successful sync". ----

app.get('/api/sync-status', (req, res) => res.json(getSyncStatus()));

app.get('/api/clients', (req, res) => {
  const { q, segment, city } = req.query;
  const { page, limit, offset } = parsePagination(req.query);
  const clauses = [];
  const params = {};
  if (q) { clauses.push('(name LIKE @q OR id LIKE @q OR pan LIKE @q)'); params.q = `%${q}%`; }
  if (segment) { clauses.push('segment = @segment'); params.segment = segment; }
  if (city) { clauses.push('city = @city'); params.city = city; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = db.prepare(`SELECT COUNT(*) as c FROM clients ${where}`).get(params).c;
  const rows = db.prepare(`SELECT * FROM clients ${where} ORDER BY id LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset });
  res.json(paginatedResponse({ rows, total, page, limit }));
});

app.get('/api/trades', (req, res) => {
  const { clientId, dateFrom, dateTo, symbol, q } = req.query;
  const { page, limit, offset } = parsePagination(req.query);
  const clauses = [];
  const params = {};
  if (clientId) { clauses.push('client_id = @clientId'); params.clientId = clientId; }
  if (dateFrom) { clauses.push('trade_date >= @dateFrom'); params.dateFrom = dateFrom; }
  if (dateTo) { clauses.push('trade_date <= @dateTo'); params.dateTo = dateTo; }
  if (symbol) { clauses.push('symbol = @symbol'); params.symbol = symbol; }
  if (q) { clauses.push('(symbol LIKE @q OR client_id LIKE @q OR id LIKE @q)'); params.q = `%${q}%`; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = db.prepare(`SELECT COUNT(*) as c FROM trades ${where}`).get(params).c;
  const rows = db.prepare(`SELECT * FROM trades ${where} ORDER BY trade_date DESC LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset });
  res.json(paginatedResponse({ rows, total, page, limit }));
});

app.get('/api/employees', (req, res) => {
  const { q, role } = req.query;
  const { page, limit, offset } = parsePagination(req.query);
  const clauses = [];
  const params = {};
  if (q) { clauses.push('(name LIKE @q OR id LIKE @q OR email LIKE @q)'); params.q = `%${q}%`; }
  if (role) { clauses.push('role = @role'); params.role = role; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = db.prepare(`SELECT COUNT(*) as c FROM employees ${where}`).get(params).c;
  const rows = db.prepare(`SELECT id, name, email, role FROM employees ${where} ORDER BY id LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset });
  res.json(paginatedResponse({ rows, total, page, limit }));
});

// Scoped to the authenticated employee - no employeeId query param accepted.
app.get('/api/my-clients', (req, res) => {
  const data = db.prepare(`
    SELECT c.* FROM clients c
    JOIN mappings m ON m.client_id = c.id
    WHERE m.employee_id = ?
    ORDER BY c.id
  `).all(req.user.id);
  res.json({ data });
});

// Employees see only their own incentive. Management sees everyone's, and may
// optionally narrow to one employee via ?employeeId= (still server-side scoped
// by role, not by trusting the caller's own identity from the query string).
app.get('/api/incentives', (req, res) => {
  if (req.user.role === 'management') {
    const { employeeId } = req.query;
    if (employeeId) {
      const row = computeIncentiveFor(employeeId);
      if (!row) return res.status(404).json({ error: 'unknown employee' });
      return res.json({ scope: 'one', data: [row] });
    }
    return res.json({ scope: 'all', data: computeAllIncentives() });
  }
  const row = computeIncentiveFor(req.user.id);
  return res.json({ scope: 'own', data: row ? [row] : [] });
});

// ---- Dashboard ----
app.get('/api/dashboard', (req, res) => res.json(getDashboardSummary()));

// ---- Sync administration (management only) ----
app.post('/api/sync/trigger', requireRole('management'), (req, res) => {
  const result = triggerManualSync();
  if (!result.started) {
    return res.status(409).json({ message: 'A sync is already in progress.' });
  }
  res.status(202).json({ message: 'Sync started.' });
});

app.post('/api/sync/pause', requireRole('management'), (req, res) => {
  stopSyncLoop();
  res.json({ message: 'Automatic sync loop paused.' });
});

app.post('/api/sync/resume', requireRole('management'), (req, res) => {
  startSyncLoop({ pullDelayHintMs: PULL_DELAY_HINT_MS });
  res.json({ message: 'Automatic sync loop resumed.' });
});

app.get('/api/sync/history', requireRole('management'), (req, res) => {
  const { page, limit } = req.query;
  const { resource } = req.query;
  res.json(getSyncHistory({ page, limit, resource }));
});

app.get('/api/sync/metrics', requireRole('management'), (req, res) => {
  res.json(getSyncMetrics());
});

const server = http.createServer(app);
initWsHub(server);

server.listen(PORT, () => {
  console.log(`Portal backend listening on :${PORT}`);
  // Kick off the perpetual, event-driven sync loop (not a cron job - see syncEngine.js).
  startSyncLoop({ pullDelayHintMs: PULL_DELAY_HINT_MS });
});

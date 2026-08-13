// The Express app: every route, every piece of middleware, in the exact order
// they were previously defined directly in server.js. This file exists so the
// app can be constructed (and exercised with supertest) WITHOUT also starting
// an HTTP listener, the WebSocket hub, or the perpetual sync loop - none of
// which a route/unit test wants as a side effect of importing the app.
//
// server.js is now the thin bootstrap: it imports createApp(), wraps it in an
// http.Server, wires up the WebSocket hub, and starts listening + the sync
// loop. Nothing about routing, middleware order, or response shapes changed -
// this is a pure extraction, not a behavior change.
import express from 'express';
import cors from 'cors';
import { db } from './db.js';
import { startSyncLoop, stopSyncLoop, getSyncStatus, triggerManualSync } from './syncEngine.js';
import { computeAllIncentives, computeIncentiveFor, computeMonthlyIncentives, computeTodayFor } from './incentives.js';
import { login, requireAuth, requireRole } from './auth.js';
import { parsePagination, paginatedResponse } from './pagination.js';
import { getSyncHistory, getSyncMetrics } from './syncHistory.js';
import { getManagementDashboard, getEmployeeDashboard } from './dashboard.js';
import { getMyTrades } from './myTrades.js';
import { getProfile } from './profile.js';
import { getClientsOverview, getEmployeesOverview, getMappingsOverview } from './managementOverview.js';
import { getSystemStatus } from './systemStatus.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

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

  // Everything below requires a valid JWT. Two authorization tiers from here on:
  //   - "self-scoped" routes: reachable by ANY authenticated role, but every query
  //     inside them filters by req.user.id - an employee token can only ever see
  //     that employee's own rows, no matter what's passed in the query string.
  //   - "management-only" routes (requireRole('management')): company-wide data.
  //     An employee token gets a 403 here, full stop - there is no code path that
  //     lets an employee reach these handlers.
  app.use('/api', requireAuth);

  app.get('/api/sync-status', (req, res) => res.json(getSyncStatus()));

  // ---- Dashboard: same URL, two completely different payloads - never the same
  // data shape (or the same underlying queries) for both roles. ----
  app.get('/api/dashboard', (req, res) => {
    if (req.user.role === 'management') return res.json(getManagementDashboard());
    return res.json(getEmployeeDashboard(req.user.id));
  });

  app.get('/api/profile', (req, res) => {
    const profile = getProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: 'PROFILE_NOT_FOUND' });
    res.json(profile);
  });

  // ---- Self-scoped (Employee) endpoints - identity comes only from req.user.id ----

  app.get('/api/my-clients', (req, res) => {
    const data = db.prepare(`
      SELECT c.*,
        COALESCE((SELECT SUM(t.brokerage) FROM trades t WHERE t.client_id = c.id), 0) as brokerage,
        (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) as last_trade_date,
        COALESCE((SELECT COUNT(*) FROM trades t WHERE t.client_id = c.id), 0) as trade_count,
        CASE
          WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) IS NULL THEN 'inactive'
          WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) >= date('now', '-30 days') THEN 'active'
          ELSE 'dormant'
        END as status
      FROM clients c
      JOIN mappings m ON m.client_id = c.id
      WHERE m.employee_id = ?
      ORDER BY c.id
    `).all(req.user.id);
    res.json({ data });
  });

  app.get('/api/my-trades', (req, res) => {
    res.json(getMyTrades(req.user.id, req.query));
  });

  app.get('/api/my-incentives', (req, res) => {
    const current = computeIncentiveFor(req.user.id);
    const today = computeTodayFor(req.user.id);
    const monthly = computeMonthlyIncentives(req.user.id, 12);
    res.json({
      current,
      today,
      monthly,
      recentChange: monthly.length >= 2 ? Number((monthly[0].incentive - monthly[1].incentive).toFixed(2)) : null,
    });
  });

  // ---- Management-only endpoints: company-wide data, RBAC-gated ----

  app.get('/api/clients', requireRole('management'), (req, res) => {
    res.json(getClientsOverview(req.query));
  });

  app.get('/api/trades', requireRole('management'), (req, res) => {
    const { clientId, employeeId, dateFrom, dateTo, symbol, q } = req.query;
    const { page, limit, offset } = parsePagination(req.query);
    const clauses = [];
    const params = {};
    const joins = [];
    if (clientId) { clauses.push('t.client_id = @clientId'); params.clientId = clientId; }
    if (employeeId) {
      joins.push('JOIN mappings m ON m.client_id = t.client_id');
      clauses.push('m.employee_id = @employeeId');
      params.employeeId = employeeId;
    }
    if (dateFrom) { clauses.push('t.trade_date >= @dateFrom'); params.dateFrom = dateFrom; }
    if (dateTo) { clauses.push('t.trade_date <= @dateTo'); params.dateTo = dateTo; }
    if (symbol) { clauses.push('t.symbol = @symbol'); params.symbol = symbol; }
    if (q) { clauses.push('(t.symbol LIKE @q OR t.client_id LIKE @q OR t.id LIKE @q)'); params.q = `%${q}%`; }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const joinSql = joins.join(' ');

    const total = db.prepare(`SELECT COUNT(*) as c FROM trades t ${joinSql} ${where}`).get(params).c;
    const rows = db.prepare(`
      SELECT t.* FROM trades t ${joinSql} ${where}
      ORDER BY t.trade_date DESC LIMIT @limit OFFSET @offset
    `).all({ ...params, limit, offset });
    res.json(paginatedResponse({ rows, total, page, limit }));
  });

  app.get('/api/employees', requireRole('management'), (req, res) => {
    res.json(getEmployeesOverview(req.query));
  });

  app.get('/api/mappings', requireRole('management'), (req, res) => {
    res.json(getMappingsOverview());
  });

  app.get('/api/incentives', requireRole('management'), (req, res) => {
    const { employeeId, q } = req.query;
    if (employeeId) {
      const row = computeIncentiveFor(employeeId);
      if (!row) return res.status(404).json({ error: 'unknown employee' });
      return res.json({ scope: 'one', data: [row] });
    }
    let data = computeAllIncentives();
    if (q) {
      const needle = q.toLowerCase();
      data = data.filter((r) => r.name.toLowerCase().includes(needle) || r.employee_id.toLowerCase().includes(needle));
    }
    return res.json({ scope: 'all', data });
  });

  app.get('/api/system', requireRole('management'), async (req, res) => {
    res.json(await getSystemStatus());
  });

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

  return app;
}

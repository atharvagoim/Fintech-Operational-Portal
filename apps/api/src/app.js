// The portal's REST API. Takes `onActivity` so serverApp.js can advance the sync
// when asked, while tests exercise routes with no side effects.
import express from 'express';
import cors from 'cors';
import { query, one } from './db.js';
import { pauseSync, resumeSync, getSyncStatus, triggerManualSync, syncEmployeesAndMappings } from './syncEngine.js';
import { computeAllIncentives, computeIncentiveFor, computeMonthlyIncentives, computeTodayFor } from './incentives.js';
import { login, requireAuth, requireRole } from './auth.js';
import { parsePagination, paginatedResponse } from './pagination.js';
import { getSyncHistory, getSyncMetrics } from './syncHistory.js';
import { getManagementDashboard, getEmployeeDashboard } from './dashboard.js';
import { getMyTrades } from './myTrades.js';
import { getProfile } from './profile.js';
import { getClientsOverview, getEmployeesOverview, getMappingsOverview } from './managementOverview.js';
import { getSystemStatus } from './systemStatus.js';
import { marketRouter } from './market.js';

// Express 4 does not catch rejected promises on its own.
const handle = (fn) => (req, res, next) => fn(req, res, next).catch(next);

export function createApp({ onActivity = async () => {} } = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  // ---- Auth ----
  // No employeeId query params anywhere below this point: every protected route
  // reads the caller's identity (and role) from the verified JWT, via req.user.
  app.post('/api/auth/login', handle(async (req, res) => {
    const { employeeId, password } = req.body || {};
    if (!employeeId || !password) return res.status(400).json({ error: 'employeeId and password are required' });
    // A brand-new database has no employees yet; load them before the first login.
    if (!(await one('SELECT 1 FROM employees LIMIT 1'))) await syncEmployeesAndMappings('auto');
    const result = await login(employeeId, password);
    if (result.error) return res.status(401).json({ error: result.error, message: 'Invalid employee id or password' });
    res.json(result);
  }));

  app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));

  // Everything below requires a valid JWT. Two authorization tiers from here on:
  //   - "self-scoped" routes: reachable by ANY authenticated role, but every query
  //     inside them filters by req.user.id - an employee token can only ever see
  //     that employee's own rows, no matter what's passed in the query string.
  //   - "management-only" routes (requireRole('management')): company-wide data.
  //     An employee token gets a 403 here, full stop - there is no code path that
  //     lets an employee reach these handlers.
  app.use('/api', requireAuth);

  // The only thing that moves the sync: the browser asks on page load, on focus,
  // and again at the time `nextCheckInMs` says while a pull is in flight.
  app.get('/api/sync-status', handle(async (req, res) => {
    await onActivity();
    res.json(await getSyncStatus());
  }));

  app.use('/api/market', marketRouter());

  // ---- Dashboard: same URL, two completely different payloads - never the same
  // data shape (or the same underlying queries) for both roles. ----
  app.get('/api/dashboard', handle(async (req, res) => {
    if (req.user.role === 'management') return res.json(await getManagementDashboard());
    return res.json(await getEmployeeDashboard(req.user.id));
  }));

  app.get('/api/profile', handle(async (req, res) => {
    const profile = await getProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: 'PROFILE_NOT_FOUND' });
    res.json(profile);
  }));

  // ---- Self-scoped (Employee) endpoints - identity comes only from req.user.id ----

  app.get('/api/my-clients', handle(async (req, res) => {
    const data = await query(`
      SELECT c.*,
        COALESCE((SELECT SUM(t.brokerage) FROM trades t WHERE t.client_id = c.id), 0) as brokerage,
        (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) as last_trade_date,
        COALESCE((SELECT COUNT(*) FROM trades t WHERE t.client_id = c.id), 0) as trade_count,
        CASE
          WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) IS NULL THEN 'inactive'
          WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) >= to_char((now() AT TIME ZONE 'utc')::date - 30, 'YYYY-MM-DD') THEN 'active'
          ELSE 'dormant'
        END as status
      FROM clients c
      JOIN mappings m ON m.client_id = c.id
      WHERE m.employee_id = $1
      ORDER BY c.id
    `, [req.user.id]);
    res.json({ data });
  }));

  app.get('/api/my-trades', handle(async (req, res) => {
    res.json(await getMyTrades(req.user.id, req.query));
  }));

  app.get('/api/my-incentives', handle(async (req, res) => {
    const current = await computeIncentiveFor(req.user.id);
    const today = await computeTodayFor(req.user.id);
    const monthly = await computeMonthlyIncentives(req.user.id, 12);
    res.json({
      current,
      today,
      monthly,
      recentChange: monthly.length >= 2 ? Number((monthly[0].incentive - monthly[1].incentive).toFixed(2)) : null,
    });
  }));

  // ---- Management-only endpoints: company-wide data, RBAC-gated ----

  app.get('/api/clients', requireRole('management'), handle(async (req, res) => {
    res.json(await getClientsOverview(req.query));
  }));

  app.get('/api/trades', requireRole('management'), handle(async (req, res) => {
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
    if (q) { clauses.push('(t.symbol ILIKE @q OR t.client_id ILIKE @q OR t.id ILIKE @q)'); params.q = `%${q}%`; }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const joinSql = joins.join(' ');

    const total = (await one(`SELECT COUNT(*) as c FROM trades t ${joinSql} ${where}`, params)).c;
    const rows = await query(`
      SELECT t.* FROM trades t ${joinSql} ${where}
      ORDER BY t.trade_date DESC LIMIT @limit OFFSET @offset
    `, { ...params, limit, offset });
    res.json(paginatedResponse({ rows, total, page, limit }));
  }));

  app.get('/api/employees', requireRole('management'), handle(async (req, res) => {
    res.json(await getEmployeesOverview(req.query));
  }));

  app.get('/api/mappings', requireRole('management'), handle(async (req, res) => {
    res.json(await getMappingsOverview());
  }));

  app.get('/api/incentives', requireRole('management'), handle(async (req, res) => {
    const { employeeId, q } = req.query;
    if (employeeId) {
      const row = await computeIncentiveFor(employeeId);
      if (!row) return res.status(404).json({ error: 'unknown employee' });
      return res.json({ scope: 'one', data: [row] });
    }
    let data = await computeAllIncentives();
    if (q) {
      const needle = q.toLowerCase();
      data = data.filter((r) => r.name.toLowerCase().includes(needle) || r.employee_id.toLowerCase().includes(needle));
    }
    return res.json({ scope: 'all', data });
  }));

  app.get('/api/system', requireRole('management'), handle(async (req, res) => {
    res.json(await getSystemStatus());
  }));

  // ---- Sync administration (management only) ----
  app.post('/api/sync/trigger', requireRole('management'), handle(async (req, res) => {
    const result = await triggerManualSync();
    if (!result.started) {
      return res.status(409).json({ message: 'A sync is already in progress.' });
    }
    res.status(202).json({ message: 'Sync started.' });
  }));

  app.post('/api/sync/pause', requireRole('management'), handle(async (req, res) => {
    await pauseSync();
    res.json({ message: 'Automatic sync paused.' });
  }));

  app.post('/api/sync/resume', requireRole('management'), handle(async (req, res) => {
    await resumeSync();
    res.json({ message: 'Automatic sync resumed.' });
  }));

  app.get('/api/sync/history', requireRole('management'), handle(async (req, res) => {
    const { page, limit, resource } = req.query;
    res.json(await getSyncHistory({ page, limit, resource }));
  }));

  app.get('/api/sync/metrics', requireRole('management'), handle(async (req, res) => {
    res.json(await getSyncMetrics());
  }));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    console.error('[api]', err);
    const status = err.status || err.statusCode || 500;
    res.status(status).json({ error: status < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR' });
  });

  return app;
}

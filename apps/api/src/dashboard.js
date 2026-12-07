// Each dashboard is ONE query returning one JSON object. With a remote database
// every query costs a network round trip, so a dozen small ones in sequence take
// seconds; this costs a single trip.
import { one } from './db.js';
import { shapeSyncStatus } from './syncEngine.js';
import { METRICS_SQL, shapeMetrics } from './syncHistory.js';

const row = (sql) => `(SELECT row_to_json(x) FROM (${sql}) x)`;
const rows = (sql) => `(SELECT COALESCE(json_agg(x), '[]'::json) FROM (${sql}) x)`;
const select = (parts) => `SELECT json_build_object(${Object.entries(parts).map(([key, sql]) => `'${key}', ${sql}`).join(', ')}) AS data`;

const money = (n) => Number((n ?? 0).toFixed(2));

function lastNDays(n) {
  const today = new Date();
  return Array.from({ length: n }, (_, i) => {
    const day = new Date(today);
    day.setDate(today.getDate() - (n - 1 - i));
    return day.toISOString().slice(0, 10);
  });
}

// `own` limits a trades query to one employee's book ($1). Every employee query
// must go through it, so a rep can never see another rep's figures.
const own = 'JOIN mappings m ON m.client_id = t.client_id AND m.employee_id = $1';

const trendSql = (join, since) => `
  SELECT t.trade_date AS day, SUM(t.brokerage) AS brokerage, COUNT(*) AS trades
  FROM trades t ${join} WHERE t.trade_date >= ${since} GROUP BY t.trade_date`;

const topSymbolsSql = (join, limit) => `
  SELECT t.symbol, SUM(t.brokerage) AS brokerage, COUNT(*) AS trades
  FROM trades t ${join} GROUP BY t.symbol ORDER BY brokerage DESC LIMIT ${limit}`;

const clientStatusSql = (join) => `
  SELECT CASE
      WHEN last_trade IS NULL THEN 'inactive'
      WHEN last_trade >= to_char((now() AT TIME ZONE 'utc')::date - 30, 'YYYY-MM-DD') THEN 'active'
      ELSE 'dormant'
    END AS status, COUNT(*) AS c
  FROM (
    SELECT c.id, MAX(t.trade_date) AS last_trade
    FROM clients c ${join} LEFT JOIN trades t ON t.client_id = c.id
    GROUP BY c.id
  ) AS per_client
  GROUP BY 1`;

const SYNC_PARTS = {
  states: rows('SELECT * FROM sync_state'),
  control: row('SELECT * FROM sync_control WHERE id = 1'),
  overall: row(METRICS_SQL.overall),
  lastRun: row(METRICS_SQL.last),
  lastSuccess: row(METRICS_SQL.lastSuccess),
};

function shapeTrend(days, found) {
  const byDay = new Map(found.map((r) => [r.day, r]));
  return days.map((day) => ({ day, brokerage: money(byDay.get(day)?.brokerage), trades: byDay.get(day)?.trades ?? 0 }));
}

const shapeSymbols = (found) => found.map((r) => ({ symbol: r.symbol, brokerage: money(r.brokerage), trades: r.trades }));

function shapeClientStatus(found) {
  const out = { active: 0, dormant: 0, inactive: 0 };
  found.forEach((r) => { out[r.status] = r.c; });
  return out;
}

/** Company-wide dashboard - management only. */
export async function getManagementDashboard() {
  const days = lastNDays(14);
  const today = days[days.length - 1];
  const { data: d } = await one(select({
    totals: row(`
      SELECT
        (SELECT COUNT(*) FROM clients) AS clients,
        (SELECT COUNT(*) FROM trades) AS trades,
        (SELECT COUNT(*) FROM employees) AS employees,
        (SELECT COALESCE(SUM(brokerage), 0) FROM trades) AS brokerage,
        (SELECT COALESCE(SUM(t.brokerage * e.incentive_rate), 0)
           FROM employees e JOIN mappings m ON m.employee_id = e.id JOIN trades t ON t.client_id = m.client_id) AS incentives`),
    today: row('SELECT COUNT(*) AS trades, COALESCE(SUM(brokerage), 0) AS brokerage FROM trades WHERE trade_date = $1'),
    recentTrades: rows('SELECT * FROM trades ORDER BY trade_date DESC, id DESC LIMIT 8'),
    recentJobs: rows('SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 8'),
    durations: rows('SELECT resource, status, duration_ms, started_at FROM sync_runs ORDER BY started_at DESC LIMIT 12'),
    trend: rows(trendSql('', '$2')),
    topSymbols: rows(topSymbolsSql('', 6)),
    clientStatus: rows(clientStatusSql('')),
    ...SYNC_PARTS,
  }), [today, days[0]]);

  const syncStatus = shapeSyncStatus(d.states, d.control);
  const metrics = shapeMetrics(d.overall, d.lastRun, d.lastSuccess);

  return {
    totals: { ...d.totals, brokerage: money(d.totals.brokerage), incentives: money(d.totals.incentives) },
    today: { trades: d.today.trades, brokerage: money(d.today.brokerage) },
    sync: {
      status: syncStatus,
      lastSuccessfulSync: metrics.lastSuccessfulRun,
      currentSyncStatus: syncStatus.lockHeldBy ? 'running' : 'idle',
      lastRun: metrics.lastRun,
      retryCount: metrics.lastRun?.retry_count ?? 0,
      lastSyncDurationMs: metrics.lastRun?.duration_ms ?? null,
      avgSyncDurationMs: metrics.avgDurationMs,
      totalRuns: metrics.totalRuns,
      successRuns: metrics.successRuns,
      failedRuns: metrics.failedRuns,
      rowsImported: metrics.rowsImported,
      rowsUpdated: metrics.rowsUpdated,
      rowsFailed: metrics.rowsFailed,
      totalRetries: metrics.totalRetries,
      recentJobs: d.recentJobs,
    },
    recentActivity: { trades: d.recentTrades },
    systemHealth: metrics.failedRuns === 0 ? 'healthy' : metrics.failedRuns < metrics.totalRuns / 2 ? 'degraded' : 'unhealthy',
    charts: {
      revenueTrend: shapeTrend(days, d.trend),
      topSymbols: shapeSymbols(d.topSymbols),
      clientStatus: shapeClientStatus(d.clientStatus),
      syncDurationTrend: d.durations.reverse(),
    },
  };
}

/** Personal dashboard for one relationship manager - never touches company-wide figures. */
export async function getEmployeeDashboard(employeeId) {
  const days = lastNDays(14);
  const today = days[days.length - 1];
  const { data: d } = await one(select({
    employee: row('SELECT name, incentive_rate FROM employees WHERE id = $1'),
    book: row('SELECT COUNT(*) AS clients FROM mappings WHERE employee_id = $1'),
    totals: row(`SELECT COALESCE(SUM(t.brokerage), 0) AS brokerage FROM trades t ${own}`),
    today: row(`SELECT COUNT(*) AS trades, COALESCE(SUM(t.brokerage), 0) AS brokerage FROM trades t ${own} WHERE t.trade_date = $2`),
    recentTrades: rows(`SELECT t.* FROM trades t ${own} ORDER BY t.trade_date DESC, t.id DESC LIMIT 8`),
    recentClientActivity: rows(`
      SELECT c.id, c.name, MAX(t.trade_date) AS last_trade_date, COUNT(t.id) AS trade_count
      FROM clients c
      JOIN mappings m ON m.client_id = c.id AND m.employee_id = $1
      LEFT JOIN trades t ON t.client_id = c.id
      GROUP BY c.id
      ORDER BY last_trade_date DESC NULLS LAST
      LIMIT 8`),
    trend: rows(trendSql(own, '$3')),
    topSymbols: rows(topSymbolsSql(own, 5)),
    clientStatus: rows(clientStatusSql('JOIN mappings m ON m.client_id = c.id AND m.employee_id = $1')),
    ...SYNC_PARTS,
  }), [employeeId, today, days[0]]);

  const syncStatus = shapeSyncStatus(d.states, d.control);
  const metrics = shapeMetrics(d.overall, d.lastRun, d.lastSuccess);

  return {
    welcomeName: d.employee?.name,
    assignedClients: d.book.clients,
    today: { date: today, trades: d.today.trades, brokerage: money(d.today.brokerage) },
    totalBrokerage: money(d.totals.brokerage),
    myIncentive: money(d.totals.brokerage * (d.employee?.incentive_rate ?? 0)),
    recentTrades: d.recentTrades,
    recentClientActivity: d.recentClientActivity,
    sync: {
      status: syncStatus,
      currentSyncStatus: syncStatus.lockHeldBy ? 'running' : 'idle',
      lastSuccessfulSync: metrics.lastSuccessfulRun,
    },
    charts: {
      revenueTrend: shapeTrend(days, d.trend),
      topSymbols: shapeSymbols(d.topSymbols),
      clientStatus: shapeClientStatus(d.clientStatus),
    },
  };
}

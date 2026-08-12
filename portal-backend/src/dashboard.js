import { db } from './db.js';
import { computeAllIncentives, computeIncentiveFor, computeTodayFor } from './incentives.js';
import { getSyncStatus } from './syncEngine.js';
import { getSyncHistory, getSyncMetrics } from './syncHistory.js';

// ---- Chart data helpers -------------------------------------------------
// Every chart on both dashboards is backed by a real aggregate query against
// the same tables the rest of the app reads - nothing here is mocked. The
// employee variants always join through `mappings` so a rep's charts can
// never include another rep's book, same as every other self-scoped query
// in this codebase.

function lastNDays(n) {
  const days = [];
  const d = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const day = new Date(d);
    day.setDate(d.getDate() - i);
    days.push(day.toISOString().slice(0, 10));
  }
  return days;
}

/** Daily brokerage for the last N days, company-wide or scoped to one employee's book. */
function getRevenueTrend({ days = 14, employeeId = null } = {}) {
  const dateList = lastNDays(days);
  const since = dateList[0];
  const rows = employeeId
    ? db.prepare(`
        SELECT t.trade_date as day, COALESCE(SUM(t.brokerage),0) as brokerage, COUNT(*) as trades
        FROM trades t JOIN mappings m ON m.client_id = t.client_id
        WHERE m.employee_id = ? AND t.trade_date >= ?
        GROUP BY t.trade_date
      `).all(employeeId, since)
    : db.prepare(`
        SELECT trade_date as day, COALESCE(SUM(brokerage),0) as brokerage, COUNT(*) as trades
        FROM trades WHERE trade_date >= ?
        GROUP BY trade_date
      `).all(since);
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return dateList.map((day) => ({
    day,
    brokerage: Number((byDay.get(day)?.brokerage ?? 0).toFixed(2)),
    trades: byDay.get(day)?.trades ?? 0,
  }));
}

/** Top symbols by brokerage generated, company-wide or scoped to one employee's book. */
function getTopSymbols({ limit = 6, employeeId = null } = {}) {
  const rows = employeeId
    ? db.prepare(`
        SELECT t.symbol, COALESCE(SUM(t.brokerage),0) as brokerage, COUNT(*) as trades
        FROM trades t JOIN mappings m ON m.client_id = t.client_id
        WHERE m.employee_id = ?
        GROUP BY t.symbol ORDER BY brokerage DESC LIMIT ?
      `).all(employeeId, limit)
    : db.prepare(`
        SELECT symbol, COALESCE(SUM(brokerage),0) as brokerage, COUNT(*) as trades
        FROM trades GROUP BY symbol ORDER BY brokerage DESC LIMIT ?
      `).all(limit);
  return rows.map((r) => ({ symbol: r.symbol, brokerage: Number(r.brokerage.toFixed(2)), trades: r.trades }));
}

/** Active/dormant/inactive client counts - same status rule used by the client list screens. */
function getClientStatusBreakdown({ employeeId = null } = {}) {
  const base = `
    SELECT
      CASE
        WHEN last_trade IS NULL THEN 'inactive'
        WHEN last_trade >= date('now','-30 days') THEN 'active'
        ELSE 'dormant'
      END as status,
      COUNT(*) as c
    FROM (
      SELECT c.id, MAX(t.trade_date) as last_trade
      FROM clients c
      ${employeeId ? 'JOIN mappings m ON m.client_id = c.id' : ''}
      LEFT JOIN trades t ON t.client_id = c.id
      ${employeeId ? 'WHERE m.employee_id = ?' : ''}
      GROUP BY c.id
    )
    GROUP BY status
  `;
  const rows = employeeId ? db.prepare(base).all(employeeId) : db.prepare(base).all();
  const out = { active: 0, dormant: 0, inactive: 0 };
  rows.forEach((r) => { out[r.status] = r.c; });
  return out;
}

/** Last N sync runs in chronological order, for a duration/throughput sparkline. */
function getSyncDurationTrend(limit = 12) {
  const rows = db.prepare(`
    SELECT resource, status, duration_ms, started_at
    FROM sync_runs ORDER BY started_at DESC LIMIT ?
  `).all(limit);
  return rows.reverse();
}

/** Company-wide dashboard - management only. */
export function getManagementDashboard() {
  const totalClients = db.prepare('SELECT COUNT(*) as c FROM clients').get().c;
  const totalTrades = db.prepare('SELECT COUNT(*) as c FROM trades').get().c;
  const totalEmployees = db.prepare('SELECT COUNT(*) as c FROM employees').get().c;
  const totalBrokerage = db.prepare('SELECT COALESCE(SUM(brokerage),0) as s FROM trades').get().s;
  const totalIncentives = computeAllIncentives().reduce((sum, r) => sum + r.incentive, 0);

  const today = new Date().toISOString().slice(0, 10);
  const todayRow = db.prepare('SELECT COUNT(*) as c, COALESCE(SUM(brokerage),0) as s FROM trades WHERE trade_date = ?').get(today);

  const syncStatus = getSyncStatus();
  const metrics = getSyncMetrics();
  const recentSyncJobs = getSyncHistory({ page: 1, limit: 8 }).data;
  const recentTrades = db.prepare('SELECT * FROM trades ORDER BY trade_date DESC, rowid DESC LIMIT 8').all();

  return {
    totals: {
      clients: totalClients,
      trades: totalTrades,
      employees: totalEmployees,
      brokerage: Number(totalBrokerage.toFixed(2)),
      incentives: Number(totalIncentives.toFixed(2)),
    },
    today: {
      trades: todayRow.c,
      brokerage: Number(todayRow.s.toFixed(2)),
    },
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
      recentJobs: recentSyncJobs,
    },
    recentActivity: {
      trades: recentTrades,
    },
    systemHealth: metrics.failedRuns === 0 ? 'healthy' : metrics.failedRuns < metrics.totalRuns / 2 ? 'degraded' : 'unhealthy',
    charts: {
      revenueTrend: getRevenueTrend({ days: 14 }),
      topSymbols: getTopSymbols({ limit: 6 }),
      clientStatus: getClientStatusBreakdown(),
      syncDurationTrend: getSyncDurationTrend(12),
    },
  };
}

/** Personal dashboard for one relationship manager - never touches company-wide tables. */
export function getEmployeeDashboard(employeeId) {
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId);
  const assignedClients = db.prepare('SELECT COUNT(*) as c FROM mappings WHERE employee_id = ?').get(employeeId).c;

  const today = new Date().toISOString().slice(0, 10);
  const todaySummary = computeTodayFor(employeeId);
  const incentive = computeIncentiveFor(employeeId);

  const recentTrades = db.prepare(`
    SELECT t.* FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    WHERE m.employee_id = ?
    ORDER BY t.trade_date DESC, t.rowid DESC
    LIMIT 8
  `).all(employeeId);

  const recentClientActivity = db.prepare(`
    SELECT c.id, c.name, MAX(t.trade_date) as last_trade_date, COUNT(t.id) as trade_count
    FROM clients c
    JOIN mappings m ON m.client_id = c.id
    LEFT JOIN trades t ON t.client_id = c.id
    WHERE m.employee_id = ?
    GROUP BY c.id
    ORDER BY last_trade_date DESC
    LIMIT 8
  `).all(employeeId);

  const syncStatus = getSyncStatus();
  const metrics = getSyncMetrics();

  return {
    welcomeName: employee?.name,
    assignedClients,
    today: { date: today, trades: todaySummary.tradeCount, brokerage: Number(todaySummary.brokerage.toFixed(2)) },
    totalBrokerage: Number((incentive?.total_brokerage ?? 0).toFixed(2)),
    myIncentive: Number((incentive?.incentive ?? 0).toFixed(2)),
    recentTrades,
    recentClientActivity,
    sync: {
      status: syncStatus,
      currentSyncStatus: syncStatus.lockHeldBy ? 'running' : 'idle',
      lastSuccessfulSync: metrics.lastSuccessfulRun,
    },
    charts: {
      revenueTrend: getRevenueTrend({ days: 14, employeeId }),
      topSymbols: getTopSymbols({ limit: 5, employeeId }),
      clientStatus: getClientStatusBreakdown({ employeeId }),
    },
  };
}

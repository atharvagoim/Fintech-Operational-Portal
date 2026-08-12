import { db } from './db.js';
import { computeAllIncentives, computeIncentiveFor, computeTodayFor } from './incentives.js';
import { getSyncStatus } from './syncEngine.js';
import { getSyncHistory, getSyncMetrics } from './syncHistory.js';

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
  };
}

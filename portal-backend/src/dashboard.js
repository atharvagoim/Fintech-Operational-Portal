import { db } from './db.js';
import { computeAllIncentives } from './incentives.js';
import { getSyncStatus } from './syncEngine.js';
import { getSyncMetrics } from './syncHistory.js';

/** Aggregate counts + sync health, for the Dashboard screen. */
export function getDashboardSummary() {
  const totalClients = db.prepare('SELECT COUNT(*) as c FROM clients').get().c;
  const totalTrades = db.prepare('SELECT COUNT(*) as c FROM trades').get().c;
  const totalEmployees = db.prepare('SELECT COUNT(*) as c FROM employees').get().c;
  const totalBrokerage = db.prepare('SELECT COALESCE(SUM(brokerage),0) as s FROM trades').get().s;
  const totalIncentives = computeAllIncentives().reduce((sum, r) => sum + r.incentive, 0);

  const syncStatus = getSyncStatus();
  const metrics = getSyncMetrics();

  return {
    totals: {
      clients: totalClients,
      trades: totalTrades,
      employees: totalEmployees,
      brokerage: Number(totalBrokerage.toFixed(2)),
      incentives: Number(totalIncentives.toFixed(2)),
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
    },
  };
}

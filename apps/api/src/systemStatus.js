// Backs the management-only System Status screen: a single place to see whether
// every moving part of the pipeline (database, mock BSE, sync) is
// actually healthy, not just "the last page I looked at loaded fine".
import { query } from './db.js';
import { pingBse } from './bseClient.js';
import { getSyncStatus, isRunning } from './syncEngine.js';
import { getSyncMetrics } from './syncHistory.js';

async function checkDatabase() {
  const startedAt = Date.now();
  try {
    await query('SELECT 1');
    return { reachable: true, latencyMs: Date.now() - startedAt };
  } catch (err) {
    return { reachable: false, latencyMs: Date.now() - startedAt, error: String(err) };
  }
}

export async function getSystemStatus() {
  const [database, bse] = await Promise.all([
    checkDatabase(),
    pingBse(),
  ]);

  const sync = await getSyncStatus();
  const metrics = await getSyncMetrics();

  const overallHealthy = database.reachable && bse.reachable && metrics.failedRuns < metrics.totalRuns;

  return {
    overallStatus: overallHealthy ? 'healthy' : 'degraded',
    database,
    mockBse: bse,
    syncLoop: {
      running: await isRunning(),
      lockHeldBy: sync.lockHeldBy,
      resources: {
        clients: sync.clients,
        trades: sync.trades,
        employees: sync.employees,
        mappings: sync.mappings,
      },
    },
    lastSuccessfulSync: metrics.lastSuccessfulRun,
    retryConfig: {
      maxRetries: Number(process.env.MAX_SYNC_RETRIES || 6),
      pullDelayHintMs: bse.defaultPullDelayMs ?? Number(process.env.MOCK_PULL_DELAY_MS || 10 * 60 * 1000),
    },
    metrics,
  };
}

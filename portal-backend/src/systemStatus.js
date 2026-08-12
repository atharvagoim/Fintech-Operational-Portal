// Backs the management-only System Status screen: a single place to see whether
// every moving part of the pipeline (DB, mock BSE, WebSocket hub, sync loop) is
// actually healthy, not just "the last page I looked at loaded fine".
import { db } from './db.js';
import { pingBse } from './bseClient.js';
import { getConnectedClientCount } from './wsHub.js';
import { getSyncStatus, isRunning } from './syncEngine.js';
import { getSyncMetrics } from './syncHistory.js';

function checkDatabase() {
  const startedAt = Date.now();
  try {
    db.prepare('SELECT 1').get();
    return { reachable: true, latencyMs: Date.now() - startedAt };
  } catch (err) {
    return { reachable: false, latencyMs: Date.now() - startedAt, error: String(err) };
  }
}

export async function getSystemStatus() {
  const [database, bse] = await Promise.all([
    Promise.resolve(checkDatabase()),
    pingBse(),
  ]);

  const sync = getSyncStatus();
  const metrics = getSyncMetrics();
  const websocket = { connectedClients: getConnectedClientCount() };

  const overallHealthy = database.reachable && bse.reachable && metrics.failedRuns < metrics.totalRuns;

  return {
    overallStatus: overallHealthy ? 'healthy' : 'degraded',
    database,
    mockBse: bse,
    websocket,
    syncLoop: {
      running: isRunning(),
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
      pullDelayHintMs: Number(process.env.MOCK_PULL_DELAY_HINT_MS || 10 * 60 * 1000),
    },
    metrics,
  };
}

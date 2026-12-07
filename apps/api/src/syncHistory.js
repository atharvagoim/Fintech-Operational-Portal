// Audit trail for every sync attempt, backing Sync History and dashboard metrics.
import { nanoid } from 'nanoid';
import { query, one } from './db.js';

export async function recordSyncRun({
  resource, trigger, status, startedAt, endedAt, retryCount = 0,
  recordsProcessed = 0, recordsInserted = 0, recordsUpdated = 0, recordsFailed = 0, failureReason = null,
}) {
  const id = nanoid(12);
  await query(`
    INSERT INTO sync_runs (id, resource, trigger, status, started_at, ended_at, duration_ms,
      retry_count, records_processed, records_inserted, records_updated, records_failed, failure_reason)
    VALUES (@id,@resource,@trigger,@status,@started_at,@ended_at,@duration_ms,
      @retry_count,@records_processed,@records_inserted,@records_updated,@records_failed,@failure_reason)
  `, {
    id, resource, trigger, status, started_at: startedAt, ended_at: endedAt,
    duration_ms: new Date(endedAt).getTime() - new Date(startedAt).getTime(),
    retry_count: retryCount, records_processed: recordsProcessed, records_inserted: recordsInserted,
    records_updated: recordsUpdated, records_failed: recordsFailed, failure_reason: failureReason,
  });
  return id;
}

export async function getSyncHistory({ page = 1, limit = 20, resource } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const l = Math.min(200, Math.max(1, Number(limit) || 20));
  const offset = (p - 1) * l;

  const where = resource ? 'WHERE resource = @resource' : '';
  const params = resource ? { resource } : {};

  const total = (await one(`SELECT COUNT(*) as c FROM sync_runs ${where}`, params)).c;
  const rows = await query(`
    SELECT * FROM sync_runs ${where}
    ORDER BY started_at DESC
    LIMIT @limit OFFSET @offset
  `, { ...params, limit: l, offset });

  return { data: rows, totalRecords: total, totalPages: Math.max(1, Math.ceil(total / l)), currentPage: p };
}

export const METRICS_SQL = {
  overall: `
    SELECT
      COUNT(*) as total_runs,
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_runs,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_runs,
      SUM(records_inserted) as rows_imported,
      SUM(records_updated) as rows_updated,
      SUM(records_failed) as rows_failed,
      SUM(retry_count) as total_retries,
      AVG(duration_ms) as avg_duration_ms
    FROM sync_runs`,
  last: 'SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 1',
  lastSuccess: "SELECT * FROM sync_runs WHERE status = 'success' ORDER BY started_at DESC LIMIT 1",
};

export function shapeMetrics(overall, last, lastSuccess) {
  return {
    totalRuns: overall.total_runs || 0,
    successRuns: overall.success_runs || 0,
    failedRuns: overall.failed_runs || 0,
    rowsImported: overall.rows_imported || 0,
    rowsUpdated: overall.rows_updated || 0,
    rowsFailed: overall.rows_failed || 0,
    totalRetries: overall.total_retries || 0,
    avgDurationMs: overall.avg_duration_ms ? Math.round(overall.avg_duration_ms) : null,
    lastRun: last || null,
    lastSuccessfulRun: lastSuccess || null,
  };
}

export async function getSyncMetrics() {
  const [overall, last, lastSuccess] = await Promise.all(
    [METRICS_SQL.overall, METRICS_SQL.last, METRICS_SQL.lastSuccess].map((sql) => one(sql)),
  );
  return shapeMetrics(overall, last, lastSuccess);
}

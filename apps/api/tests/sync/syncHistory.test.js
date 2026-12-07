import { describe, it, expect, beforeEach } from 'vitest';
import { recordSyncRun, getSyncHistory, getSyncMetrics } from '../../src/syncHistory.js';
import { resetDb } from '../helpers/fixtures.js';

beforeEach(async () => { await resetDb(); });

async function run(overrides = {}) {
  const startedAt = overrides.startedAt || new Date(Date.now() - 1000).toISOString();
  const endedAt = overrides.endedAt || new Date().toISOString();
  return await recordSyncRun({
    resource: 'trades', trigger: 'auto', status: 'success', startedAt, endedAt,
    retryCount: 0, recordsProcessed: 10, recordsInserted: 8, recordsUpdated: 2, recordsFailed: 0,
    ...overrides,
  });
}

describe('recordSyncRun()', () => {
  it('stores a run and computes duration_ms from started/ended timestamps', async () => {
    const startedAt = '2026-01-01T00:00:00.000Z';
    const endedAt = '2026-01-01T00:00:02.500Z';
    const id = await run({ startedAt, endedAt });
    const history = await getSyncHistory({ page: 1, limit: 10 });
    const row = history.data.find((r) => r.id === id);
    expect(row.duration_ms).toBe(2500);
  });

  it('generates a unique id per run', async () => {
    const id1 = await run();
    const id2 = await run();
    expect(id1).not.toBe(id2);
  });

  it('stores retry count, record counts, and failure reason correctly', async () => {
    const id = await run({ status: 'failed', retryCount: 4, recordsFailed: 3, failureReason: 'BSE_PULL_FAILED' });
    const row = (await getSyncHistory({})).data.find((r) => r.id === id);
    expect(row.status).toBe('failed');
    expect(row.retry_count).toBe(4);
    expect(row.records_failed).toBe(3);
    expect(row.failure_reason).toBe('BSE_PULL_FAILED');
  });
});

describe('getSyncHistory()', () => {
  it('returns rows newest-first', async () => {
    await run({ resource: 'clients', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:00:01Z' });
    await run({ resource: 'clients', startedAt: '2026-01-02T00:00:00Z', endedAt: '2026-01-02T00:00:01Z' });
    const { data } = await getSyncHistory({ page: 1, limit: 10 });
    expect(data[0].started_at).toBe('2026-01-02T00:00:00Z');
    expect(data[1].started_at).toBe('2026-01-01T00:00:00Z');
  });

  it('filters by resource', async () => {
    await run({ resource: 'clients' });
    await run({ resource: 'trades' });
    await run({ resource: 'trades' });
    const { data, totalRecords } = await getSyncHistory({ resource: 'trades' });
    expect(totalRecords).toBe(2);
    expect(data.every((r) => r.resource === 'trades')).toBe(true);
  });

  it('paginates correctly', async () => {
    for (let i = 0; i < 25; i++) await run({ startedAt: new Date(2026, 0, 1, 0, 0, i).toISOString(), endedAt: new Date(2026, 0, 1, 0, 0, i + 1).toISOString() });
    const page1 = await getSyncHistory({ page: 1, limit: 10 });
    const page2 = await getSyncHistory({ page: 2, limit: 10 });
    expect(page1.data).toHaveLength(10);
    expect(page2.data).toHaveLength(10);
    expect(page1.totalRecords).toBe(25);
    expect(page1.totalPages).toBe(3);
    expect(page1.data[0].id).not.toBe(page2.data[0].id);
  });

  it('returns an empty page (not an error) when there is no history yet', async () => {
    const { data, totalRecords, totalPages } = await getSyncHistory({});
    expect(data).toEqual([]);
    expect(totalRecords).toBe(0);
    expect(totalPages).toBe(1);
  });
});

describe('getSyncMetrics()', () => {
  it('aggregates totals across success and failed runs', async () => {
    await run({ status: 'success', recordsInserted: 10, recordsUpdated: 5, retryCount: 0 });
    await run({ status: 'failed', recordsInserted: 0, recordsUpdated: 0, retryCount: 3, recordsFailed: 7 });
    const metrics = await getSyncMetrics();
    expect(metrics.totalRuns).toBe(2);
    expect(metrics.successRuns).toBe(1);
    expect(metrics.failedRuns).toBe(1);
    expect(metrics.rowsImported).toBe(10);
    expect(metrics.rowsUpdated).toBe(5);
    expect(metrics.rowsFailed).toBe(7);
    expect(metrics.totalRetries).toBe(3);
  });

  it('reports the most recent run and most recent successful run separately', async () => {
    await run({ status: 'success', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:00:01Z' });
    const lastId = await run({ status: 'failed', startedAt: '2026-01-02T00:00:00Z', endedAt: '2026-01-02T00:00:01Z' });
    const metrics = await getSyncMetrics();
    expect(metrics.lastRun.id).toBe(lastId);
    expect(metrics.lastRun.status).toBe('failed');
    expect(metrics.lastSuccessfulRun.status).toBe('success');
  });

  it('returns sane zero-value defaults with no runs recorded', async () => {
    const metrics = await getSyncMetrics();
    expect(metrics.totalRuns).toBe(0);
    expect(metrics.failedRuns).toBe(0);
    expect(metrics.avgDurationMs).toBeNull();
    expect(metrics.lastRun).toBeNull();
    expect(metrics.lastSuccessfulRun).toBeNull();
  });
});

// Exercises syncEngine's retry/backoff behavior end-to-end (triggerManualSync
// -> pullAndIngest's internal retry loop -> sync_runs + sync_state), with
// src/bseClient.js mocked so no real network call ever happens and with fake
// timers so exponential backoff (up to 30s per attempt) doesn't make the
// test suite slow. MAX_SYNC_RETRIES is set to 3 by tests/helpers/setupEnv.js,
// which syncEngine.js reads once at import time.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/bseClient.js', () => ({
  startClientsPull: vi.fn(),
  startTradesPull: vi.fn(),
  getPullStatus: vi.fn(),
  getPullResult: vi.fn(),
  fetchEmployees: vi.fn(),
  fetchMappings: vi.fn(),
  pingBse: vi.fn(),
}));

const bseClient = await import('../../src/bseClient.js');
const { triggerManualSync, getSyncStatus } = await import('../../src/syncEngine.js');
const { getSyncHistory } = await import('../../src/syncHistory.js');
const { resetDb } = await import('../helpers/fixtures.js');
const syncLock = await import('../../src/syncLock.js');

/** Instantly-succeeding job: no polling loop iterations, no retries. */
function immediateSuccessJob(id = 'job-1') {
  return { id, status: 'succeeded', resultCount: 0 };
}

async function driveRetriesToCompletion(maxAdvances = 8, stepMs = 40000) {
  for (let i = 0; i < maxAdvances; i++) {
    await vi.advanceTimersByTimeAsync(stepMs);
    const status = getSyncStatus();
    if (['completed', 'failed'].includes(status.clients.status) && ['completed', 'failed'].includes(status.trades.status)) {
      return;
    }
  }
}

beforeEach(() => {
  resetDb();
  if (syncLock.isLocked()) syncLock.release();
  // vi.fn() call history and queued mockResolvedValueOnce/mockRejectedValueOnce
  // entries persist across `it()` blocks within the same file unless cleared -
  // without this, toHaveBeenCalledTimes() assertions accumulate counts from
  // every earlier test in this file.
  vi.clearAllMocks();
  vi.useFakeTimers();
  bseClient.fetchEmployees.mockResolvedValue([]);
  bseClient.fetchMappings.mockResolvedValue([]);
  // trades pull always succeeds trivially - these tests exercise the clients
  // resource's retry behavior; trades is kept out of the way.
  bseClient.startTradesPull.mockResolvedValue(immediateSuccessJob('trades-job'));
  bseClient.getPullStatus.mockResolvedValue({ status: 'succeeded' });
  bseClient.getPullResult.mockResolvedValue({ data: [], resultCount: 0 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('retry logic - successful sync on first attempt', () => {
  it('records retry_count 0 and status success when the pull succeeds immediately', async () => {
    bseClient.startClientsPull.mockResolvedValue(immediateSuccessJob('clients-job'));

    triggerManualSync();
    await driveRetriesToCompletion();

    expect(getSyncStatus().clients.status).toBe('completed');
    const { data } = getSyncHistory({ resource: 'clients', limit: 1 });
    expect(data[0].status).toBe('success');
    expect(data[0].retry_count).toBe(0);
    expect(bseClient.startClientsPull).toHaveBeenCalledTimes(1);
  });
});

describe('retry logic - failure then successful retry', () => {
  it('retries once after a single failure and then succeeds', async () => {
    bseClient.startClientsPull
      .mockRejectedValueOnce(new Error('BSE_TIMEOUT: simulated'))
      .mockResolvedValueOnce(immediateSuccessJob('clients-job-2'));

    triggerManualSync();
    await driveRetriesToCompletion();

    expect(getSyncStatus().clients.status).toBe('completed');
    expect(getSyncStatus().clients.consecutive_failures).toBe(0); // reset on success
    const { data } = getSyncHistory({ resource: 'clients', limit: 1 });
    expect(data[0].status).toBe('success');
    expect(data[0].retry_count).toBe(1);
    expect(bseClient.startClientsPull).toHaveBeenCalledTimes(2);
  });
});

describe('retry logic - multiple retries before eventual success', () => {
  it('retries twice (three total attempts) and then succeeds, recording retry_count 2', async () => {
    bseClient.startClientsPull
      .mockRejectedValueOnce(new Error('mid-pull failure #1'))
      .mockRejectedValueOnce(new Error('mid-pull failure #2'))
      .mockResolvedValueOnce(immediateSuccessJob('clients-job-3'));

    triggerManualSync();
    await driveRetriesToCompletion();

    expect(getSyncStatus().clients.status).toBe('completed');
    const { data } = getSyncHistory({ resource: 'clients', limit: 1 });
    expect(data[0].status).toBe('success');
    expect(data[0].retry_count).toBe(2);
    expect(bseClient.startClientsPull).toHaveBeenCalledTimes(3);
  });
});

describe('retry logic - maximum retry limit reached', () => {
  it('gives up after MAX_SYNC_RETRIES (3) retries and marks the resource failed', async () => {
    bseClient.startClientsPull.mockRejectedValue(new Error('BSE permanently down'));

    triggerManualSync();
    await driveRetriesToCompletion();

    expect(getSyncStatus().clients.status).toBe('failed');
    const { data } = getSyncHistory({ resource: 'clients', limit: 1 });
    expect(data[0].status).toBe('failed');
    expect(data[0].retry_count).toBe(3); // MAX_SYNC_RETRIES from setupEnv.js
    expect(data[0].failure_reason).toMatch(/BSE permanently down/);
    // 1 initial attempt + 3 retries = 4 total calls
    expect(bseClient.startClientsPull).toHaveBeenCalledTimes(4);
  });

  it('does not retry forever - the sync loop is not wedged after giving up', async () => {
    bseClient.startClientsPull.mockRejectedValue(new Error('still down'));
    triggerManualSync();
    await driveRetriesToCompletion();
    // A subsequent manual trigger must be able to acquire the lock again -
    // proof the lock was released even on total failure, not just on success.
    const second = triggerManualSync();
    expect(second.started).toBe(true);
  });
});

describe('retry logic - job that fails validation (not a transport error) also retries', () => {
  it('retries when the pull "succeeds" but the payload fails staging validation', async () => {
    bseClient.startClientsPull
      .mockResolvedValueOnce({ id: 'bad-job', status: 'succeeded', resultCount: 1 })
      .mockResolvedValueOnce(immediateSuccessJob('good-job'));
    bseClient.getPullStatus.mockResolvedValue({ status: 'succeeded' });
    bseClient.getPullResult
      .mockResolvedValueOnce({ data: [{ id: '', name: 'missing id' }], resultCount: 1 }) // invalid -> validation fails
      .mockResolvedValueOnce({ data: [], resultCount: 0 });

    triggerManualSync();
    await driveRetriesToCompletion();

    expect(getSyncStatus().clients.status).toBe('completed');
    const { data } = getSyncHistory({ resource: 'clients', limit: 1 });
    expect(data[0].status).toBe('success');
    expect(data[0].retry_count).toBe(1);
  });
});

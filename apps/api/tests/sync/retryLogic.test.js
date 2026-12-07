// Drives the sync state machine one tick() at a time with the BSE client mocked.
// MAX_SYNC_RETRIES=3 and zero backoff come from tests/helpers/setupEnv.js.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../src/bseClient.js', () => ({
  startClientsPull: vi.fn(),
  startTradesPull: vi.fn(),
  getPullStatus: vi.fn(),
  getPullResult: vi.fn(),
  fetchEmployees: vi.fn(),
  fetchMappings: vi.fn(),
  pingBse: vi.fn(),
}));

const bse = await import('../../src/bseClient.js');
const { tick, triggerManualSync, pauseSync, resumeSync, getSyncStatus } = await import('../../src/syncEngine.js');
const { getSyncHistory } = await import('../../src/syncHistory.js');
const { resetDb } = await import('../helpers/fixtures.js');
const { db } = await import('../helpers/db.js');
const { runCycle } = await import('../helpers/sync.js');

const succeeded = (id = 'job') => ({ id, status: 'succeeded', resultCount: 0 });
const lastClientsRun = async () => (await getSyncHistory({ resource: 'clients', limit: 1 })).data[0];

beforeEach(async () => {
  await resetDb();
  vi.resetAllMocks();
  bse.fetchEmployees.mockResolvedValue([]);
  bse.fetchMappings.mockResolvedValue([]);
  bse.startClientsPull.mockResolvedValue(succeeded('clients-job'));
  bse.startTradesPull.mockResolvedValue(succeeded('trades-job'));
  bse.getPullResult.mockResolvedValue({ data: [] });
});

describe('retry logic', () => {
  it('records retry_count 0 when the pull succeeds first time', async () => {
    await runCycle();
    expect((await getSyncStatus()).clients.status).toBe('completed');
    expect(await lastClientsRun()).toMatchObject({ status: 'success', retry_count: 0 });
  });

  it('retries after failures and records how many it took', async () => {
    bse.startClientsPull
      .mockRejectedValueOnce(new Error('failure #1'))
      .mockRejectedValueOnce(new Error('failure #2'));
    await runCycle();
    expect((await getSyncStatus()).clients).toMatchObject({ status: 'completed', consecutive_failures: 0 });
    expect(await lastClientsRun()).toMatchObject({ status: 'success', retry_count: 2 });
    expect(bse.startClientsPull).toHaveBeenCalledTimes(3);
  });

  it('gives up after MAX_SYNC_RETRIES and still moves on to trades', async () => {
    bse.startClientsPull.mockRejectedValue(new Error('BSE permanently down'));
    await runCycle();
    const status = await getSyncStatus();
    expect(status.clients.status).toBe('failed');
    expect(status.trades.status).toBe('completed');
    expect(status.lockHeldBy).toBeNull();
    const run = await lastClientsRun();
    expect(run).toMatchObject({ status: 'failed', retry_count: 3 });
    expect(run.failure_reason).toMatch(/BSE permanently down/);
    expect(bse.startClientsPull).toHaveBeenCalledTimes(4);
  });

  it('retries when the payload fails validation', async () => {
    bse.startClientsPull.mockResolvedValueOnce({ id: 'bad', status: 'succeeded', resultCount: 1 });
    bse.getPullResult.mockResolvedValueOnce({ data: [{ id: '', name: 'missing id' }] });
    await runCycle();
    expect(await lastClientsRun()).toMatchObject({ status: 'success', retry_count: 1 });
  });
});

describe('pulls in flight', () => {
  const running = (id, delayMs = 600_000) => ({ id, status: 'running', createdAt: new Date().toISOString(), delayMs });

  it('starts clients and trades together and says when to come back', async () => {
    bse.startClientsPull.mockResolvedValue(running('c-job'));
    bse.startTradesPull.mockResolvedValue(running('t-job'));

    await tick();
    const status = await getSyncStatus();
    expect(status.clients).toMatchObject({ status: 'running', current_job_id: 'c-job' });
    expect(status.trades).toMatchObject({ status: 'running', current_job_id: 't-job' });
    expect(status.nextCheckInMs).toBe(60_000); // due in 10 min, capped
  });

  it('does not ask BSE again before the job is due', async () => {
    bse.startClientsPull.mockResolvedValue(running('c-job'));
    await tick();
    await tick();
    await tick();
    expect(bse.getPullStatus).not.toHaveBeenCalled();
  });

  it('resumes the same job once due, then goes quiet', async () => {
    bse.startClientsPull.mockResolvedValue(running('slow-job', 0));
    bse.getPullStatus.mockResolvedValue({ status: 'succeeded', resultCount: 0 });
    await tick();
    await tick();
    expect(bse.getPullStatus).toHaveBeenCalledWith('slow-job');
    expect(bse.startClientsPull).toHaveBeenCalledTimes(1);
    expect((await getSyncStatus()).nextCheckInMs).toBeNull();
  });
});

describe('on demand: no schedule', () => {
  it('does nothing at all while the data is fresh', async () => {
    await tick();
    vi.clearAllMocks();
    expect(await tick()).toEqual({ ran: false });
    expect(bse.fetchEmployees).not.toHaveBeenCalled();
    expect(bse.startClientsPull).not.toHaveBeenCalled();
  });

  it('refreshes when asked after the data has gone stale', async () => {
    await tick();
    await db.prepare('UPDATE sync_control SET last_finished_at = ?').run(Date.now() - 16 * 60 * 1000);
    expect(await tick()).toEqual({ ran: true });
  });

  it('a manual trigger ignores freshness', async () => {
    await tick();
    await runCycle();
    expect(bse.startClientsPull).toHaveBeenCalledTimes(2);
  });

  it('only moves last_changed_at when rows actually change', async () => {
    const client = { id: 'C1', name: 'A', pan: 'P', segment: 'Equity', city: 'Pune', created_at: '2026-01-01' };
    bse.startClientsPull.mockResolvedValue({ id: 'c', status: 'succeeded', resultCount: 1 });
    bse.getPullResult.mockImplementation(async (id) => ({ data: id === 'c' ? [client] : [] }));

    await runCycle();
    const first = (await getSyncStatus()).clients;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await runCycle();
    const second = (await getSyncStatus()).clients;

    expect(second.last_changed_at).toBe(first.last_changed_at);
    expect(second.last_success_at).not.toBe(first.last_success_at);
  });
});

describe('single-instance lease and pause', () => {
  it('concurrent ticks: only one runs', async () => {
    const results = await Promise.all([tick(), tick()]);
    expect(results.filter((r) => r.ran)).toHaveLength(1);
  });

  it('reclaims an expired lease left by a dead instance', async () => {
    await db.prepare('UPDATE sync_control SET lock_token = ?, locked_until = ?').run('dead', Date.now() - 1);
    expect(await tick()).toEqual({ ran: true });
  });

  it('refuses a second manual trigger while a cycle is in progress', async () => {
    expect(await triggerManualSync()).toEqual({ started: true });
    expect(await triggerManualSync()).toEqual({ started: false });
    expect((await getSyncStatus()).lockHeldBy).toBe('manual');
  });

  it('paused: no automatic refresh, but a manual one still runs', async () => {
    await pauseSync();
    expect(await tick()).toEqual({ ran: false });
    await runCycle();
    expect((await getSyncStatus()).clients.status).toBe('completed');
    await resumeSync();
    await db.prepare('UPDATE sync_control SET last_finished_at = 0').run();
    expect(await tick()).toEqual({ ran: true });
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

// MAX_SYNC_RETRIES must be overridden to 0 BEFORE syncEngine.js (transitively
// imported by app.js) is first evaluated, since it reads the env var once at
// module load time. Static `import`s are hoisted above any plain statement in
// the same file, so the override has to happen before a *dynamic* import.
process.env.MAX_SYNC_RETRIES = '0';
// BSE_API_URL already points at an unreachable host (set in setupEnv.js), so
// with zero retries a triggered sync fails near-instantly instead of chewing
// through real backoff delays in the background during this file's other tests.

// Mocked (rather than left pointed at the real unreachable host) so the
// "second trigger while one is in flight" test is deterministic: hitting a
// real unreachable host can fail (ECONNREFUSED) fast enough that the
// background sync's lock is already released before the second HTTP request
// lands, making the 409 assertion flaky. Other tests here don't care how the
// pull resolves, only about trigger/lock/route behavior, so a fast-rejecting
// default preserves their original (real-network) intent while removing the
// flakiness.
vi.mock('../../src/bseClient.js', () => ({
  startClientsPull: vi.fn(),
  startTradesPull: vi.fn(),
  getPullStatus: vi.fn(),
  getPullResult: vi.fn(),
  fetchEmployees: vi.fn(),
  fetchMappings: vi.fn(),
  pingBse: vi.fn(),
}));

const request_ = request; // keep supertest import used above the dynamic ones for readability
const bseClient = await import('../../src/bseClient.js');
const { buildApp } = await import('../helpers/appHelper.js');
const { resetDb, seedStandard } = await import('../helpers/fixtures.js');
const { managementToken, rm1Token, authHeader } = await import('../helpers/authHelpers.js');
const syncLock = await import('../../src/syncLock.js');
const { stopSyncLoop } = await import('../../src/syncEngine.js');
const { recordSyncRun } = await import('../../src/syncHistory.js');

const app = buildApp();

beforeEach(() => {
  resetDb();
  seedStandard();
  if (syncLock.isLocked()) syncLock.release();
  vi.clearAllMocks();
  bseClient.fetchEmployees.mockResolvedValue([]);
  bseClient.fetchMappings.mockResolvedValue([]);
  // A small setTimeout-based delay (rather than an immediately-rejecting
  // Promise) matters here: syncEngine's perpetual auto-loop (started by
  // POST /api/sync/resume) begins its next cycle the instant the previous
  // one finishes, with no delay inserted. An instantly-rejecting mock turns
  // that into a synchronous-ish busy loop that never yields a macrotask back
  // to the event loop, starving the test runner. A few milliseconds of real
  // delay per attempt reproduces the natural pacing a real (failing) network
  // call would have, without slowing the "lock releases" test (which only
  // waits 300ms) or the retry-count checks (MAX_SYNC_RETRIES=0 here).
  const fastFailure = () => new Promise((_, reject) => {
    setTimeout(() => reject(new Error('BSE unreachable (simulated)')), 5);
  });
  bseClient.startClientsPull.mockImplementation(fastFailure);
  bseClient.startTradesPull.mockImplementation(fastFailure);
});

afterEach(() => {
  stopSyncLoop();
  if (syncLock.isLocked()) syncLock.release();
});

describe('POST /api/sync/trigger', () => {
  it('202s and starts a sync for a management token', async () => {
    const res = await request_(app).post('/api/sync/trigger').set(authHeader(managementToken()));
    expect(res.status).toBe(202);
    expect(res.body.message).toEqual(expect.any(String));
  });

  it('a second trigger while one is already in flight returns 409 (only one sync executes)', async () => {
    // Keep the first sync's pull perpetually in flight so its lock is still
    // held when the second request arrives.
    bseClient.startClientsPull.mockImplementation(() => new Promise(() => {}));
    bseClient.startTradesPull.mockImplementation(() => new Promise(() => {}));

    const first = await request_(app).post('/api/sync/trigger').set(authHeader(managementToken()));
    expect(first.status).toBe(202);
    const second = await request_(app).post('/api/sync/trigger').set(authHeader(managementToken()));
    expect(second.status).toBe(409);
    expect(second.body.message).toMatch(/already in progress/i);
  });

  it('403s for an employee token (management-only action)', async () => {
    const res = await request_(app).post('/api/sync/trigger').set(authHeader(rm1Token()));
    expect(res.status).toBe(403);
  });

  it('the lock releases after the (failing, zero-retry) sync finishes, allowing a subsequent trigger', async () => {
    await request_(app).post('/api/sync/trigger').set(authHeader(managementToken()));
    // Let the background cycle (which fails immediately with 0 retries against
    // an unreachable host) run to completion.
    await new Promise((r) => setTimeout(r, 300));
    const res = await request_(app).post('/api/sync/trigger').set(authHeader(managementToken()));
    expect(res.status).toBe(202);
  });
});

describe('POST /api/sync/pause and /api/sync/resume', () => {
  it('pause 200s for management', async () => {
    const res = await request_(app).post('/api/sync/pause').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
  });

  it('resume 200s for management', async () => {
    const res = await request_(app).post('/api/sync/resume').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
  });
});

describe('GET /api/sync/history', () => {
  it('200s with paginated sync run history for management', async () => {
    recordSyncRun({ resource: 'trades', trigger: 'auto', status: 'success', startedAt: new Date().toISOString(), endedAt: new Date().toISOString() });
    const res = await request_(app).get('/api/sync/history').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it('filters by resource query param', async () => {
    recordSyncRun({ resource: 'clients', trigger: 'auto', status: 'success', startedAt: new Date().toISOString(), endedAt: new Date().toISOString() });
    recordSyncRun({ resource: 'trades', trigger: 'auto', status: 'success', startedAt: new Date().toISOString(), endedAt: new Date().toISOString() });
    const res = await request_(app).get('/api/sync/history').query({ resource: 'clients' }).set(authHeader(managementToken()));
    expect(res.body.data.every((r) => r.resource === 'clients')).toBe(true);
  });

  it('403s for an employee token', async () => {
    const res = await request_(app).get('/api/sync/history').set(authHeader(rm1Token()));
    expect(res.status).toBe(403);
  });
});

describe('GET /api/sync/metrics', () => {
  it('200s with aggregate metrics for management', async () => {
    recordSyncRun({ resource: 'trades', trigger: 'manual', status: 'failed', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), failureReason: 'x' });
    const res = await request_(app).get('/api/sync/metrics').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.totalRuns).toBeGreaterThan(0);
  });
});

describe('GET /api/sync-status (self-scoped route, any authenticated role)', () => {
  it('is reachable by an employee token (not management-only)', async () => {
    const res = await request_(app).get('/api/sync-status').set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ clients: expect.any(Object), trades: expect.any(Object) }));
  });
});

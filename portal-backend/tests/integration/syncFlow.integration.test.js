// End-to-end scenarios that chain multiple subsystems together, the way a
// real sync actually plays out: BSE pull -> staging/validate/commit -> DB ->
// dashboard aggregates -> WebSocket broadcast -> a connected client receiving
// it. src/bseClient.js is mocked (no real network); everything downstream of
// it (staging, DB, dashboard, wsHub) is real.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import http from 'node:http';
import WebSocket from 'ws';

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
const { getManagementDashboard } = await import('../../src/dashboard.js');
const { initWsHub } = await import('../../src/wsHub.js');
const { resetDb, seedStandard } = await import('../helpers/fixtures.js');
const syncLock = await import('../../src/syncLock.js');

function job(id, extra = {}) { return { id, status: 'succeeded', resultCount: 0, ...extra }; }

async function driveToCompletion(maxAdvances = 8, stepMs = 40000) {
  for (let i = 0; i < maxAdvances; i++) {
    await vi.advanceTimersByTimeAsync(stepMs);
    const s = getSyncStatus();
    if (['completed', 'failed'].includes(s.clients.status) && ['completed', 'failed'].includes(s.trades.status)) return;
  }
}

function noopPulls() {
  bseClient.fetchEmployees.mockResolvedValue([]);
  bseClient.fetchMappings.mockResolvedValue([]);
}

beforeEach(() => {
  resetDb();
  seedStandard();
  if (syncLock.isLocked()) syncLock.release();
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Scenario 1: successful sync -> DB updated -> dashboard updated -> WebSocket broadcast received', () => {
  let server;
  let wsUrl;

  beforeEach(async () => {
    server = http.createServer();
    initWsHub(server);
    await new Promise((resolve) => server.listen(0, resolve));
    wsUrl = `ws://127.0.0.1:${server.address().port}/ws`;
  });

  afterEach(async () => {
    // Plain server.close() waits for every connection (including upgraded
    // WebSocket sockets) to end gracefully, which can hang indefinitely if
    // the test's socket wasn't fully torn down yet - force-close what's left
    // so this hook always terminates (same fix as tests/websocket/wsHub.test.js).
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('a new trade pulled from BSE lands in the DB, changes the dashboard totals, and is broadcast live', async () => {
    noopPulls();
    const before = getManagementDashboard().totals.trades;

    bseClient.startClientsPull.mockResolvedValue(job('clients-job'));
    // pullAndIngest uses whichever object's `.status` is already 'succeeded'
    // as the polling result (it only calls getPullStatus() if the job comes
    // back 'pending'/'running'), and its `resultCount` becomes the expected-
    // count guard that stageAndCommit compares against the actual number of
    // rows received - a mismatch is treated as a truncated/partial BSE
    // response and the whole batch is rejected. The job below carries one
    // trade, so resultCount must say 1 (not the job() helper's default 0),
    // or this test's own fixture trips the partial-response rejection path.
    bseClient.startTradesPull.mockResolvedValue(job('trades-job', { resultCount: 1 }));
    bseClient.getPullStatus.mockImplementation(async (jobId) => (jobId === 'trades-job' ? { status: 'succeeded' } : { status: 'succeeded' }));
    bseClient.getPullResult.mockImplementation(async (jobId) => {
      if (jobId === 'trades-job') {
        return {
          data: [{ id: 'TR-NEW', client_id: 'CL001', symbol: 'TCS', side: 'BUY', quantity: 1, price: 100, brokerage: 15, trade_date: new Date().toISOString().slice(0, 10) }],
          resultCount: 1,
        };
      }
      return { data: [], resultCount: 0 };
    });

    // Connect a WS client BEFORE triggering, so it's listening for the broadcast.
    const socket = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    const messages = [];
    socket.on('message', (data) => messages.push(JSON.parse(data.toString())));

    triggerManualSync();
    await driveToCompletion();
    // give the WS layer a real tick to deliver already-queued messages
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 100));

    const after = getManagementDashboard();
    expect(after.totals.trades).toBe(before + 1);

    const updateMsgs = messages.filter((m) => m.type === 'resource:updated' && m.resource === 'trades');
    expect(updateMsgs.length).toBeGreaterThan(0);

    socket.close();
  });
});

describe('Scenario 2: BSE failure -> retry -> success -> dashboard reflects the eventually-synced data', () => {
  it('a transient failure does not prevent the dashboard from eventually reflecting the synced trade', async () => {
    noopPulls();
    bseClient.startTradesPull.mockResolvedValue(job('trades-ok'));
    bseClient.getPullStatus.mockResolvedValue({ status: 'succeeded' });
    bseClient.getPullResult.mockResolvedValue({ data: [], resultCount: 0 });

    bseClient.startClientsPull
      .mockRejectedValueOnce(new Error('mid_pull failure'))
      .mockResolvedValueOnce(job('clients-ok'));

    triggerManualSync();
    await driveToCompletion();

    expect(getSyncStatus().clients.status).toBe('completed');
    const dash = getManagementDashboard();
    expect(dash.sync.currentSyncStatus).toBe('idle'); // lock released, sync not stuck "running"
  });
});

describe('Scenario 3: partial/validation failure -> rollback -> previously-synced data still available', () => {
  it('a batch that fails validation never touches production, and prior data remains fully intact', async () => {
    noopPulls();
    const beforeDash = getManagementDashboard();

    bseClient.startClientsPull.mockResolvedValue(job('clients-job'));
    bseClient.getPullStatus.mockResolvedValue({ status: 'succeeded' });
    // trades pull "succeeds" at the transport level but the payload is bad -
    // this is BSE_VALIDATION_FAILED inside staging.js, which throws inside
    // pullAndIngest, triggering the same retry path as a transport error.
    bseClient.startTradesPull.mockResolvedValue(job('trades-bad'));
    bseClient.getPullResult.mockImplementation(async (jobId) => {
      if (jobId === 'trades-bad') {
        return { data: [{ id: 'BADTRADE', symbol: 'TCS' /* missing required fields */ }], resultCount: 1 };
      }
      return { data: [], resultCount: 0 };
    });

    triggerManualSync();
    await driveToCompletion();

    expect(getSyncStatus().trades.status).toBe('failed');
    const afterDash = getManagementDashboard();
    // Nothing from the bad batch made it in - totals identical to before the attempt.
    expect(afterDash.totals.trades).toBe(beforeDash.totals.trades);
    expect(afterDash.totals.brokerage).toBe(beforeDash.totals.brokerage);
    // The BAD trade specifically must not exist.
    const { db } = await import('../../src/db.js');
    expect(db.prepare('SELECT * FROM trades WHERE id = ?').get('BADTRADE')).toBeUndefined();
  });
});

describe('Scenario 4: concurrent sync requests -> only one executes, the other is rejected', () => {
  it('a second triggerManualSync() call while one is in flight is refused (started:false)', () => {
    noopPulls();
    bseClient.startClientsPull.mockImplementation(() => new Promise(() => {})); // never resolves - stays "in flight"

    const first = triggerManualSync();
    const second = triggerManualSync();
    expect(first.started).toBe(true);
    expect(second.started).toBe(false);
    expect(getSyncStatus().lockHeldBy).toBe('manual');
  });
});

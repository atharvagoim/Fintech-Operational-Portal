// End to end with no mocks: the sync engine pulls from the real mock BSE over
// HTTP, commits into Postgres, and the dashboard reflects it.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createServerApp } from '../../src/serverApp.js';
import { getSyncStatus } from '../../src/syncEngine.js';
import { getManagementDashboard } from '../../src/dashboard.js';
import { resetDb } from '../helpers/fixtures.js';
import { runCycle } from '../helpers/sync.js';
import { db } from '../helpers/db.js';
import { getDataset } from '../../../mock-bse/src/data.js';

const app = createServerApp();
let server;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  process.env.BSE_API_URL = `http://127.0.0.1:${server.address().port}/api/mock-bse`;
  process.env.MOCK_PULL_DELAY_MS = '1';
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  await resetDb();
  process.env.MOCK_FAILURE_RATE = '0';
});

describe('full sync against the mock BSE', () => {
  it('a first login on an empty database works, then a cycle loads the whole dataset', async () => {
    const login = await request(app).post('/api/auth/login').send({ employeeId: 'EMP001', password: 'password123' });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('management');

    await runCycle();
    const data = getDataset();
    const dash = await getManagementDashboard();
    expect(dash.totals).toMatchObject({
      clients: data.clients.length, trades: data.trades.length, employees: data.employees.length,
    });
  });

  it('a second cycle updates rows instead of duplicating them', async () => {
    await runCycle();
    await runCycle();
    const { c } = await db.prepare('SELECT COUNT(*) as c FROM trades').get();
    expect(c).toBe(getDataset().trades.length);
  });

  it.each(['mid_pull', 'http500', 'partial_response', 'corrupted_payload'])(
    '%s on every pull: resources are marked failed and no bad data lands',
    async (mode) => {
      process.env.MOCK_FAILURE_RATE = '1';
      process.env.MOCK_FAILURE_MODES = mode;
      await runCycle();
      const status = await getSyncStatus();
      expect(status.clients.status).toBe('failed');
      expect(status.trades.status).toBe('failed');
      expect((await getManagementDashboard()).totals.trades).toBe(0);
      delete process.env.MOCK_FAILURE_MODES;
    },
  );
});

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { buildApp } from '../helpers/appHelper.js';
import { resetDb, seedStandard } from '../helpers/fixtures.js';
import { managementToken, rm1Token, rm2Token, authHeader } from '../helpers/authHelpers.js';

const app = buildApp();

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

describe('GET /api/dashboard - same URL, role-gated shape', () => {
  it('returns the organization-wide shape for management (totals, employees, brokerage stats, sync info)', async () => {
    const res = await request(app).get('/api/dashboard').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual(expect.objectContaining({
      clients: expect.any(Number), trades: expect.any(Number), employees: expect.any(Number),
      brokerage: expect.any(Number), incentives: expect.any(Number),
    }));
    expect(res.body.sync).toBeDefined();
    expect(res.body.systemHealth).toEqual(expect.any(String));
  });

  it('returns the personal shape for an employee (assigned clients, own incentive, own trades)', async () => {
    const res = await request(app).get('/api/dashboard').set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    expect(res.body.assignedClients).toBe(2);
    expect(res.body.myIncentive).toBeCloseTo(17.5, 5);
    expect(Array.isArray(res.body.recentTrades)).toBe(true);
    expect(res.body.totals).toBeUndefined(); // that's the management shape
  });

  it('two different employees hitting the same URL get two different, correctly-scoped payloads', async () => {
    const rm1Res = await request(app).get('/api/dashboard').set(authHeader(rm1Token()));
    const rm2Res = await request(app).get('/api/dashboard').set(authHeader(rm2Token()));
    expect(rm1Res.body.assignedClients).not.toBe(rm2Res.body.assignedClients);
    expect(rm1Res.body.welcomeName).not.toBe(rm2Res.body.welcomeName);
  });

  it('401s with no auth', async () => {
    const res = await request(app).get('/api/dashboard');
    expect(res.status).toBe(401);
  });
});

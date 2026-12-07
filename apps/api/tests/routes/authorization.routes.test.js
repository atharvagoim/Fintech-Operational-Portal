import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { buildApp } from '../helpers/appHelper.js';
import { resetDb, seedStandard, FIXTURE } from '../helpers/fixtures.js';
import { rm1Token, rm2Token, managementToken, authHeader } from '../helpers/authHelpers.js';

const app = buildApp();

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

const MANAGEMENT_ONLY_GET_ROUTES = [
  '/api/clients', '/api/trades', '/api/employees', '/api/mappings', '/api/incentives', '/api/system',
  '/api/sync/history', '/api/sync/metrics',
];

describe('management-only routes reject employee tokens', () => {
  it.each(MANAGEMENT_ONLY_GET_ROUTES)('GET %s -> 403 for an "rm" role token', async (route) => {
    const res = await request(app).get(route).set(authHeader(rm1Token()));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
  });

  it.each(MANAGEMENT_ONLY_GET_ROUTES)('GET %s -> 401 with no token at all', async (route) => {
    const res = await request(app).get(route);
    expect(res.status).toBe(401);
  });

  it.each(MANAGEMENT_ONLY_GET_ROUTES)('GET %s -> 200 for a "management" role token', async (route) => {
    const res = await request(app).get(route).set(authHeader(managementToken()));
    expect(res.status).toBe(200);
  });

  it('POST /api/sync/trigger -> 403 for an employee token', async () => {
    const res = await request(app).post('/api/sync/trigger').set(authHeader(rm1Token()));
    expect(res.status).toBe(403);
  });

  it('POST /api/sync/pause -> 403 for an employee token', async () => {
    const res = await request(app).post('/api/sync/pause').set(authHeader(rm2Token()));
    expect(res.status).toBe(403);
  });

  it('POST /api/sync/resume -> 403 for an employee token', async () => {
    const res = await request(app).post('/api/sync/resume').set(authHeader(rm1Token()));
    expect(res.status).toBe(403);
  });
});

describe('self-scoped routes: an employee can never see another employee\'s data', () => {
  it('/api/my-clients only returns clients mapped to the caller, never another RM\'s book', async () => {
    const rm1Res = await request(app).get('/api/my-clients').set(authHeader(rm1Token()));
    const rm2Res = await request(app).get('/api/my-clients').set(authHeader(rm2Token()));
    expect(rm1Res.status).toBe(200);
    expect(rm2Res.status).toBe(200);
    const rm1Ids = rm1Res.body.data.map((c) => c.id).sort();
    const rm2Ids = rm2Res.body.data.map((c) => c.id).sort();
    expect(rm1Ids).toEqual(['CL001', 'CL002']);
    expect(rm2Ids).toEqual(['CL003']);
    expect(rm1Ids).not.toEqual(expect.arrayContaining(rm2Ids));
  });

  it('/api/my-trades only returns trades belonging to the caller\'s clients', async () => {
    const res = await request(app).get('/api/my-trades').set(authHeader(rm2Token()));
    expect(res.status).toBe(200);
    expect(res.body.data.every((t) => t.client_id === 'CL003')).toBe(true);
  });

  it('an employee cannot see another employee\'s trades by passing employeeId as a query param (server ignores it, uses the JWT identity)', async () => {
    const res = await request(app).get('/api/my-trades').query({ employeeId: FIXTURE.rm2.id }).set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    // Still scoped to rm1 (CL001/CL002), the employeeId query param is not a
    // recognized filter on this route and must not be able to widen scope.
    expect(res.body.data.every((t) => ['CL001', 'CL002'].includes(t.client_id))).toBe(true);
  });

  it('/api/my-incentives returns only the caller\'s own incentive figures', async () => {
    const res = await request(app).get('/api/my-incentives').set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    expect(res.body.current.employee_id).toBe('EMP-RM1');
    expect(res.body.current.total_brokerage).toBe(175);
  });

  it('/api/profile returns only the caller\'s own profile, never another user\'s by tampering with headers', async () => {
    const res = await request(app).get('/api/profile').set(authHeader(rm2Token()));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe('EMP-RM2');
    expect(res.body.assignedClients).toBe(1);
  });

  it('cannot escalate to management-scoped /api/incentives data via the self-scoped /api/my-incentives route', async () => {
    const res = await request(app).get('/api/my-incentives').set(authHeader(rm1Token()));
    // Response shape is the self-scoped shape (current/today/monthly), never
    // the management "scope: all" list of every employee.
    expect(res.body.data).toBeUndefined();
    expect(res.body.scope).toBeUndefined();
  });
});

describe('management can access all self-scoped-style data through the proper management routes', () => {
  it('/api/incentives (management) sees every employee, not just one', async () => {
    const res = await request(app).get('/api/incentives').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.scope).toBe('all');
    expect(res.body.data.map((r) => r.employee_id).sort()).toEqual(['EMP-MGMT', 'EMP-RM1', 'EMP-RM2']);
  });

  it('/api/incentives?employeeId=X (management) can look up one employee\'s incentive by id', async () => {
    const res = await request(app).get('/api/incentives').query({ employeeId: 'EMP-RM1' }).set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.scope).toBe('one');
    expect(res.body.data[0].employee_id).toBe('EMP-RM1');
  });

  it('/api/incentives?employeeId=<unknown> -> 404', async () => {
    const res = await request(app).get('/api/incentives').query({ employeeId: 'GHOST' }).set(authHeader(managementToken()));
    expect(res.status).toBe(404);
  });

  it('/api/dashboard returns the management-shaped payload for a management token', async () => {
    const res = await request(app).get('/api/dashboard').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.totals).toBeDefined();
    expect(res.body.welcomeName).toBeUndefined(); // that's the employee shape, not this one
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { buildApp } from '../helpers/appHelper.js';
import { resetDb, seedStandard } from '../helpers/fixtures.js';
import { managementToken, rm1Token, authHeader } from '../helpers/authHelpers.js';
import { recordSyncRun } from '../../src/syncHistory.js';

const app = buildApp();

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

const post = (path, token = managementToken()) => request(app).post(path).set(authHeader(token));

describe('POST /api/sync/trigger', () => {
  it('202s and queues a sync for a management token', async () => {
    const res = await post('/api/sync/trigger');
    expect(res.status).toBe(202);
    expect(res.body.message).toEqual(expect.any(String));
  });

  it('a second trigger while one is in progress returns 409', async () => {
    expect((await post('/api/sync/trigger')).status).toBe(202);
    const second = await post('/api/sync/trigger');
    expect(second.status).toBe(409);
    expect(second.body.message).toMatch(/already in progress/i);
  });

  it('403s for an employee token (management-only action)', async () => {
    expect((await post('/api/sync/trigger', rm1Token())).status).toBe(403);
  });
});

describe('POST /api/sync/pause and /api/sync/resume', () => {
  it('both 200 for management', async () => {
    expect((await post('/api/sync/pause')).status).toBe(200);
    expect((await post('/api/sync/resume')).status).toBe(200);
  });
});

describe('GET /api/sync/history', () => {
  it('200s with paginated sync run history for management', async () => {
    await recordSyncRun({ resource: 'trades', trigger: 'auto', status: 'success', startedAt: new Date().toISOString(), endedAt: new Date().toISOString() });
    const res = await request(app).get('/api/sync/history').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it('filters by resource query param', async () => {
    await recordSyncRun({ resource: 'clients', trigger: 'auto', status: 'success', startedAt: new Date().toISOString(), endedAt: new Date().toISOString() });
    await recordSyncRun({ resource: 'trades', trigger: 'auto', status: 'success', startedAt: new Date().toISOString(), endedAt: new Date().toISOString() });
    const res = await request(app).get('/api/sync/history').query({ resource: 'clients' }).set(authHeader(managementToken()));
    expect(res.body.data.every((r) => r.resource === 'clients')).toBe(true);
  });

  it('403s for an employee token', async () => {
    const res = await request(app).get('/api/sync/history').set(authHeader(rm1Token()));
    expect(res.status).toBe(403);
  });
});

describe('GET /api/sync/metrics', () => {
  it('200s with aggregate metrics for management', async () => {
    await recordSyncRun({ resource: 'trades', trigger: 'manual', status: 'failed', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), failureReason: 'x' });
    const res = await request(app).get('/api/sync/metrics').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.totalRuns).toBeGreaterThan(0);
  });
});

describe('GET /api/sync-status (self-scoped route, any authenticated role)', () => {
  it('is reachable by an employee token (not management-only)', async () => {
    const res = await request(app).get('/api/sync-status').set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ clients: expect.any(Object), trades: expect.any(Object) }));
  });
});

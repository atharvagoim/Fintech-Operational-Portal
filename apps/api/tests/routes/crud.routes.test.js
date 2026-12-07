import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { db } from '../helpers/db.js';
import { buildApp } from '../helpers/appHelper.js';
import { resetDb, seedStandard } from '../helpers/fixtures.js';
import { managementToken, rm1Token, authHeader } from '../helpers/authHelpers.js';

const app = buildApp();

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

describe('GET /api/clients (management)', () => {
  it('returns the standard paginated envelope', async () => {
    const res = await request(app).get('/api/clients').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({
      data: expect.any(Array), totalRecords: 3, totalPages: 1, currentPage: 1,
    }));
  });

  it('search (q) matches by name', async () => {
    const res = await request(app).get('/api/clients').query({ q: 'Alpha' }).set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.data.map((c) => c.id)).toEqual(['CL001']);
  });

  it('filters by segment', async () => {
    const res = await request(app).get('/api/clients').query({ segment: 'F&O' }).set(authHeader(managementToken()));
    expect(res.body.data.every((c) => c.segment === 'F&O')).toBe(true);
    expect(res.body.data).toHaveLength(1);
  });

  it('filters by employeeId (clients mapped to one RM)', async () => {
    const res = await request(app).get('/api/clients').query({ employeeId: 'EMP-RM2' }).set(authHeader(managementToken()));
    expect(res.body.data.map((c) => c.id)).toEqual(['CL003']);
  });

  it('paginates with a small limit', async () => {
    const page1 = await request(app).get('/api/clients').query({ page: 1, limit: 2 }).set(authHeader(managementToken()));
    const page2 = await request(app).get('/api/clients').query({ page: 2, limit: 2 }).set(authHeader(managementToken()));
    expect(page1.body.data).toHaveLength(2);
    expect(page2.body.data).toHaveLength(1);
    expect(page1.body.totalPages).toBe(2);
  });

  it('each client row includes its assigned employee and computed brokerage/status', async () => {
    const res = await request(app).get('/api/clients').query({ q: 'Alpha' }).set(authHeader(managementToken()));
    const client = res.body.data[0];
    expect(client.assigned_employee_id).toBe('EMP-RM1');
    expect(client.brokerage).toBe(150); // CL001: 100 + 50
    expect(client.status).toBe('active'); // traded today
  });
});

describe('GET /api/trades (management)', () => {
  it('returns all trades company-wide, paginated', async () => {
    const res = await request(app).get('/api/trades').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.totalRecords).toBe(4);
  });

  it('filters by clientId', async () => {
    const res = await request(app).get('/api/trades').query({ clientId: 'CL001' }).set(authHeader(managementToken()));
    expect(res.body.data.every((t) => t.client_id === 'CL001')).toBe(true);
    expect(res.body.data).toHaveLength(2);
  });

  it('filters by employeeId via the mappings join', async () => {
    const res = await request(app).get('/api/trades').query({ employeeId: 'EMP-RM2' }).set(authHeader(managementToken()));
    expect(res.body.data.every((t) => t.client_id === 'CL003')).toBe(true);
  });

  it('filters by symbol', async () => {
    const res = await request(app).get('/api/trades').query({ symbol: 'RELIANCE' }).set(authHeader(managementToken()));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].client_id).toBe('CL003');
  });

  it('search (q) matches symbol, client id, or trade id', async () => {
    const res = await request(app).get('/api/trades').query({ q: 'TR001' }).set(authHeader(managementToken()));
    expect(res.body.data.map((t) => t.id)).toEqual(['TR001']);
  });

  it('an unrecognized/empty filter combination returns an empty (not erroring) result set', async () => {
    const res = await request(app).get('/api/trades').query({ symbol: 'DOES_NOT_EXIST' }).set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.totalRecords).toBe(0);
  });
});

describe('GET /api/employees (management)', () => {
  it('returns every employee with computed brokerage/incentive totals', async () => {
    const res = await request(app).get('/api/employees').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.totalRecords).toBe(3);
    const rm1 = res.body.data.find((e) => e.id === 'EMP-RM1');
    expect(rm1.total_brokerage).toBe(175);
    expect(rm1.assigned_clients).toBe(2);
  });

  it('filters by role', async () => {
    const res = await request(app).get('/api/employees').query({ role: 'management' }).set(authHeader(managementToken()));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe('EMP-MGMT');
  });

  it('search (q) matches employee name/id/email', async () => {
    const res = await request(app).get('/api/employees').query({ q: 'Arjun' }).set(authHeader(managementToken()));
    expect(res.body.data.map((e) => e.id)).toEqual(['EMP-RM1']);
  });
});

describe('GET /api/mappings (management)', () => {
  it('groups clients under each RM with counts and org-wide stats', async () => {
    const res = await request(app).get('/api/mappings').set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    const rm1 = res.body.data.find((r) => r.employeeId === 'EMP-RM1');
    expect(rm1.clientCount).toBe(2);
    expect(res.body.stats.totalMappings).toBe(3);
    expect(res.body.stats.unmappedClients).toBe(0);
  });

  it('counts an unmapped client correctly', async () => {
    const ts = new Date().toISOString();
    await db.prepare('INSERT INTO clients (id,name,pan,segment,city,created_at,synced_at) VALUES (?,?,?,?,?,?,?)')
      .run('CLORPHAN', 'Orphan Client', 'ORPHAN123X', 'Equity', 'Mumbai', ts, ts);
    const res = await request(app).get('/api/mappings').set(authHeader(managementToken()));
    expect(res.body.stats.unmappedClients).toBe(1);
  });
});

describe('GET /api/my-trades (self-scoped) - pagination, search, sort', () => {
  it('sorts by brokerage ascending/descending', async () => {
    const asc = await request(app).get('/api/my-trades').query({ sort: 'brokerage', dir: 'asc' }).set(authHeader(rm1Token()));
    const desc = await request(app).get('/api/my-trades').query({ sort: 'brokerage', dir: 'desc' }).set(authHeader(rm1Token()));
    const ascValues = asc.body.data.map((t) => t.brokerage);
    const descValues = desc.body.data.map((t) => t.brokerage);
    expect(ascValues).toEqual([...ascValues].sort((a, b) => a - b));
    expect(descValues).toEqual([...ascValues].reverse());
  });

  it('an invalid/unsortable column falls back to the default sort rather than erroring', async () => {
    const res = await request(app).get('/api/my-trades').query({ sort: 'DROP TABLE trades; --' }).set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
  });

  it('filters by date range', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const res = await request(app).get('/api/my-trades').query({ dateFrom: today, dateTo: today }).set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    expect(res.body.data.every((t) => t.trade_date === today)).toBe(true);
  });
});

describe('pagination edge cases', () => {
  it('clamps an out-of-range page to still return a valid (possibly empty) response', async () => {
    const res = await request(app).get('/api/clients').query({ page: 999 }).set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.currentPage).toBe(999);
  });

  it('a non-numeric page/limit falls back to defaults instead of erroring', async () => {
    const res = await request(app).get('/api/clients').query({ page: 'abc', limit: 'xyz' }).set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    expect(res.body.currentPage).toBe(1);
  });

  it('limit is capped at the maximum (200) even if a larger value is requested', async () => {
    const res = await request(app).get('/api/clients').query({ limit: 999999 }).set(authHeader(managementToken()));
    expect(res.status).toBe(200);
    // With only 3 clients seeded this just proves it doesn't error; the cap
    // itself is unit-tested directly against parsePagination() too.
    expect(res.body.data.length).toBeLessThanOrEqual(200);
  });
});

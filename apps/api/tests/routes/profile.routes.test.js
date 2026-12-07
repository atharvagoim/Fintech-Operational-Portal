import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { buildApp } from '../helpers/appHelper.js';
import { resetDb, seedStandard } from '../helpers/fixtures.js';
import { rm1Token, authHeader } from '../helpers/authHelpers.js';

const app = buildApp();

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

describe('GET /api/profile', () => {
  it('200s with the caller\'s own profile fields', async () => {
    const res = await request(app).get('/api/profile').set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({
      id: 'EMP-RM1', name: 'Arjun RM', role: 'rm', assignedClients: 2,
    }));
  });

  it('404s if the token subject no longer corresponds to a real employee (e.g. removed after issuance)', async () => {
    const ghostToken = jwt.sign({ sub: 'EMP-GHOST', role: 'rm', name: 'Ghost' }, process.env.JWT_SECRET);
    const res = await request(app).get('/api/profile').set(authHeader(ghostToken));
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('PROFILE_NOT_FOUND');
  });

  it('401s with no token', async () => {
    const res = await request(app).get('/api/profile');
    expect(res.status).toBe(401);
  });
});

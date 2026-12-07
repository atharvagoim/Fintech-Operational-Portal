import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { buildApp } from '../helpers/appHelper.js';
import { resetDb, seedStandard, FIXTURE } from '../helpers/fixtures.js';
import { rm1Token, authHeader } from '../helpers/authHelpers.js';

const app = buildApp();

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

describe('POST /api/auth/login', () => {
  it('200s with a token + user for correct employee id + password', async () => {
    const res = await request(app).post('/api/auth/login').send({ employeeId: FIXTURE.rm1.id, password: FIXTURE.password });
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toEqual({ id: FIXTURE.rm1.id, name: FIXTURE.rm1.name, role: 'rm' });
  });

  it('logs in a management employee with the correct role in the response', async () => {
    const res = await request(app).post('/api/auth/login').send({ employeeId: FIXTURE.management.id, password: FIXTURE.password });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('management');
  });

  it('401s on a wrong password', async () => {
    const res = await request(app).post('/api/auth/login').send({ employeeId: FIXTURE.rm1.id, password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('INVALID_CREDENTIALS');
  });

  it('401s on an unknown employee id', async () => {
    const res = await request(app).post('/api/auth/login').send({ employeeId: 'NOPE', password: FIXTURE.password });
    expect(res.status).toBe(401);
  });

  it('400s when employeeId is missing', async () => {
    const res = await request(app).post('/api/auth/login').send({ password: FIXTURE.password });
    expect(res.status).toBe(400);
  });

  it('400s when password is missing', async () => {
    const res = await request(app).post('/api/auth/login').send({ employeeId: FIXTURE.rm1.id });
    expect(res.status).toBe(400);
  });

  it('400s on a completely empty body', async () => {
    const res = await request(app).post('/api/auth/login').send({});
    expect(res.status).toBe(400);
  });
});

describe('GET /api/auth/me', () => {
  it('200s with the caller identity for a valid token', async () => {
    const res = await request(app).get('/api/auth/me').set(authHeader(rm1Token()));
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(FIXTURE.rm1.id);
  });

  it('401s with no Authorization header', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('401s with a malformed Authorization header', async () => {
    const res = await request(app).get('/api/auth/me').set({ Authorization: 'not-bearer-format' });
    expect(res.status).toBe(401);
  });

  it('401s with a token signed by a different secret (invalid signature)', async () => {
    const forged = jwt.sign({ sub: FIXTURE.rm1.id, role: 'management', name: 'Hacker' }, 'wrong-secret');
    const res = await request(app).get('/api/auth/me').set(authHeader(forged));
    expect(res.status).toBe(401);
  });

  it('401s with an expired token', async () => {
    const expired = jwt.sign({ sub: FIXTURE.rm1.id, role: 'rm', name: 'x' }, process.env.JWT_SECRET, { expiresIn: -1 });
    const res = await request(app).get('/api/auth/me').set(authHeader(expired));
    expect(res.status).toBe(401);
  });

  it('401s with a syntactically invalid token', async () => {
    const res = await request(app).get('/api/auth/me').set(authHeader('garbage.token.value'));
    expect(res.status).toBe(401);
  });

  it('a valid but forged (wrong-secret) token cannot be used to escalate to management on a real protected route', async () => {
    const forgedManagement = jwt.sign({ sub: FIXTURE.rm1.id, role: 'management', name: 'Hacker' }, 'wrong-secret');
    const res = await request(app).get('/api/clients').set(authHeader(forgedManagement));
    expect(res.status).toBe(401); // signature check fails before role is ever consulted
  });
});

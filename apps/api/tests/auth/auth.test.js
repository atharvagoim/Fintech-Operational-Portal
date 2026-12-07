import { describe, it, expect, beforeEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import {
  login, hashPassword, verifyPassword, issueToken, getLastLogin,
  requireAuth, requireRole,
} from '../../src/auth.js';
import { resetDb, seedEmployees, FIXTURE } from '../helpers/fixtures.js';

beforeEach(async () => {
  await resetDb();
  await seedEmployees();
});

describe('password hashing', () => {
  it('hashes and verifies a matching password', async () => {
    const hash = hashPassword('correct-horse');
    expect(hash).not.toBe('correct-horse');
    expect(verifyPassword('correct-horse', hash)).toBe(true);
  });

  it('rejects a non-matching password', async () => {
    const hash = hashPassword('correct-horse');
    expect(verifyPassword('wrong-password', hash)).toBe(false);
  });
});

describe('login()', () => {
  it('succeeds with a valid employee id + password, returning a token and user', async () => {
    const result = await login(FIXTURE.rm1.id, FIXTURE.password);
    expect(result.error).toBeUndefined();
    expect(result.token).toEqual(expect.any(String));
    expect(result.user).toEqual({ id: FIXTURE.rm1.id, name: FIXTURE.rm1.name, role: 'rm' });
  });

  it('issues a token that decodes back to the correct subject/role', async () => {
    const result = await login(FIXTURE.management.id, FIXTURE.password);
    const payload = jwt.decode(result.token);
    expect(payload.sub).toBe(FIXTURE.management.id);
    expect(payload.role).toBe('management');
  });

  it('rejects an unknown employee id', async () => {
    const result = await login('EMP-DOES-NOT-EXIST', FIXTURE.password);
    expect(result.error).toBe('INVALID_CREDENTIALS');
    expect(result.token).toBeUndefined();
  });

  it('rejects a known employee id with the wrong password', async () => {
    const result = await login(FIXTURE.rm1.id, 'totally-wrong');
    expect(result.error).toBe('INVALID_CREDENTIALS');
  });

  it('rejects an employee that exists but has no credential row (never synced through ensureCredentials)', async () => {
    const { db } = await import('../helpers/db.js');
    const ts = new Date().toISOString();
    await db.prepare('INSERT INTO employees (id,name,email,role,incentive_rate,synced_at) VALUES (?,?,?,?,?,?)')
      .run('EMP-NO-CRED', 'No Cred', 'nocred@vexafintech.ai', 'rm', 0.05, ts);
    const result = await login('EMP-NO-CRED', FIXTURE.password);
    expect(result.error).toBe('INVALID_CREDENTIALS');
  });

  it('records lastLoginAt across successive logins (previousLoginAt reflects the prior login)', async () => {
    const first = await login(FIXTURE.rm2.id, FIXTURE.password);
    expect(first.previousLoginAt).toBeNull();
    const afterFirst = await getLastLogin(FIXTURE.rm2.id);
    expect(afterFirst).toEqual(expect.any(String));

    const second = await login(FIXTURE.rm2.id, FIXTURE.password);
    expect(second.previousLoginAt).toBe(afterFirst);
  });

  it('getLastLogin returns null for an employee who has never logged in', async () => {
    expect(await getLastLogin('EMP-NEVER-LOGGED-IN')).toBeNull();
  });
});

describe('requireAuth middleware', () => {
  function mockRes() {
    const res = {};
    res.status = vi.fn(() => res);
    res.json = vi.fn(() => res);
    return res;
  }

  it('rejects a request with no Authorization header (401)', async () => {
    const req = { headers: {} };
    const res = mockRes();
    const next = vi.fn();
    requireAuth(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a malformed Authorization header (not "Bearer <token>")', async () => {
    const req = { headers: { authorization: 'Token abc123' } };
    const res = mockRes();
    const next = vi.fn();
    requireAuth(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an Authorization header with the Bearer scheme but no token', async () => {
    const req = { headers: { authorization: 'Bearer ' } };
    const res = mockRes();
    const next = vi.fn();
    requireAuth(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('rejects a token signed with the wrong secret (invalid signature)', async () => {
    const badToken = jwt.sign({ sub: FIXTURE.rm1.id, role: 'rm', name: 'x' }, 'not-the-real-secret');
    const req = { headers: { authorization: `Bearer ${badToken}` } };
    const res = mockRes();
    const next = vi.fn();
    requireAuth(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an expired token', async () => {
    const expired = jwt.sign(
      { sub: FIXTURE.rm1.id, role: 'rm', name: 'x' },
      process.env.JWT_SECRET,
      { expiresIn: -10 }, // already expired
    );
    const req = { headers: { authorization: `Bearer ${expired}` } };
    const res = mockRes();
    const next = vi.fn();
    requireAuth(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a garbage/non-JWT token string', async () => {
    const req = { headers: { authorization: 'Bearer not.a.jwt' } };
    const res = mockRes();
    const next = vi.fn();
    requireAuth(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('accepts a valid token and attaches req.user from its payload', async () => {
    const token = issueToken(FIXTURE.rm1);
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = mockRes();
    const next = vi.fn();
    requireAuth(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(req.user).toEqual({ id: FIXTURE.rm1.id, role: 'rm', name: FIXTURE.rm1.name });
  });
});

describe('requireRole middleware factory', () => {
  function mockRes() {
    const res = {};
    res.status = vi.fn(() => res);
    res.json = vi.fn(() => res);
    return res;
  }

  it('401s if req.user was never set (requireAuth did not run first)', async () => {
    const mw = requireRole('management');
    const req = {};
    const res = mockRes();
    const next = vi.fn();
    mw(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('403s an authenticated user whose role is not in the allowed list', async () => {
    const mw = requireRole('management');
    const req = { user: { id: FIXTURE.rm1.id, role: 'rm' } };
    const res = mockRes();
    const next = vi.fn();
    mw(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('allows a user whose role is in the allowed list through to next()', async () => {
    const mw = requireRole('management');
    const req = { user: { id: FIXTURE.management.id, role: 'management' } };
    const res = mockRes();
    const next = vi.fn();
    mw(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('supports multiple allowed roles', async () => {
    const mw = requireRole('management', 'rm');
    const req = { user: { id: FIXTURE.rm1.id, role: 'rm' } };
    const res = mockRes();
    const next = vi.fn();
    mw(req, res, next);
    expect(next).toHaveBeenCalledOnce();
  });
});

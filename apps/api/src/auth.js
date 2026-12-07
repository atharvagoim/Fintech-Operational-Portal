// JWT authentication + role-based authorization.
//
// Employees authenticate with their employee id + a password (auto-provisioned
// with a default password the first time an employee is synced from the internal
// app - see ensureCredentials() in syncEngine.js). A successful login returns a
// signed JWT carrying { sub: employeeId, role, name }; every protected route reads
// the caller's identity from that token, never from a client-supplied query param.
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { query, one } from './db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-insecure-secret-change-me';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';
export const DEFAULT_PASSWORD = process.env.DEFAULT_EMPLOYEE_PASSWORD || 'password123';

if (!process.env.JWT_SECRET) {
  // A publicly known secret on a public deployment would let anyone forge a login.
  if (process.env.VERCEL) throw new Error('JWT_SECRET must be set in Vercel environment variables.');
  console.warn('[auth] JWT_SECRET is not set - using an insecure development default. Set JWT_SECRET in production.');
}

export function hashPassword(plain) {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain, hash) {
  return bcrypt.compareSync(plain, hash);
}

export function issueToken(employee) {
  return jwt.sign(
    { sub: employee.id, role: employee.role, name: employee.name },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN },
  );
}

export async function getLastLogin(employeeId) {
  const row = await one('SELECT last_login_at FROM credentials WHERE employee_id = $1', [employeeId]);
  return row?.last_login_at ?? null;
}

export async function login(employeeId, password) {
  const employee = await one('SELECT * FROM employees WHERE id = $1', [employeeId]);
  const cred = await one('SELECT * FROM credentials WHERE employee_id = $1', [employeeId]);
  if (!employee || !cred) return { error: 'INVALID_CREDENTIALS' };
  if (!verifyPassword(password, cred.password_hash)) return { error: 'INVALID_CREDENTIALS' };
  await query('UPDATE credentials SET last_login_at = $1 WHERE employee_id = $2', [new Date().toISOString(), employeeId]);
  return {
    token: issueToken(employee),
    user: { id: employee.id, name: employee.name, role: employee.role },
    previousLoginAt: cred.last_login_at,
  };
}

/** Express middleware: requires a valid Bearer JWT, attaches req.user. */
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Missing or malformed Authorization header' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = { id: payload.sub, role: payload.role, name: payload.name };
    next();
  } catch {
    return res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Invalid or expired token' });
  }
}

/** Express middleware factory: requires req.user.role to be one of `roles`. */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: `Requires role: ${roles.join(' or ')}` });
    }
    next();
  };
}

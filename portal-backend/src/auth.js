// JWT authentication + role-based authorization.
//
// Employees authenticate with their employee id + a password (auto-provisioned
// with a default password the first time an employee is synced from the internal
// app - see ensureCredentials() in syncEngine.js). A successful login returns a
// signed JWT carrying { sub: employeeId, role, name }; every protected route reads
// the caller's identity from that token, never from a client-supplied query param.
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { db } from './db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-insecure-secret-change-me';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';
export const DEFAULT_PASSWORD = process.env.DEFAULT_EMPLOYEE_PASSWORD || 'password123';

if (!process.env.JWT_SECRET) {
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

// Last-login tracking for the Profile screen. Kept in-process (not a DB column) -
// it's presentational metadata, not business data the sync/staging pipeline owns,
// so there's no need to touch the schema for it.
const lastLoginAt = new Map();

export function getLastLogin(employeeId) {
  return lastLoginAt.get(employeeId) || null;
}

export function login(employeeId, password) {
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId);
  const cred = db.prepare('SELECT * FROM credentials WHERE employee_id = ?').get(employeeId);
  if (!employee || !cred) return { error: 'INVALID_CREDENTIALS' };
  if (!verifyPassword(password, cred.password_hash)) return { error: 'INVALID_CREDENTIALS' };
  const previousLoginAt = lastLoginAt.get(employeeId) || null;
  lastLoginAt.set(employeeId, new Date().toISOString());
  return {
    token: issueToken(employee),
    user: { id: employee.id, name: employee.name, role: employee.role },
    previousLoginAt,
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

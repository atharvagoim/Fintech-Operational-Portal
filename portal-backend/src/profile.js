import { db } from './db.js';
import { getLastLogin } from './auth.js';

/** The logged-in user's own profile - identity, role, and (for RMs) their book. */
export function getProfile(userId) {
  const employee = db.prepare('SELECT id, name, email, role, incentive_rate, synced_at FROM employees WHERE id = ?').get(userId);
  if (!employee) return null;

  const assignedClientCount = db.prepare('SELECT COUNT(*) as c FROM mappings WHERE employee_id = ?').get(userId).c;
  const credential = db.prepare('SELECT created_at FROM credentials WHERE employee_id = ?').get(userId);

  return {
    id: employee.id,
    name: employee.name,
    email: employee.email,
    role: employee.role,
    incentiveRate: employee.incentive_rate,
    assignedClients: assignedClientCount,
    lastLogin: getLastLogin(userId),
    accountCreatedAt: credential?.created_at ?? null,
    lastSyncedAt: employee.synced_at,
  };
}

import { one } from './db.js';
import { getLastLogin } from './auth.js';

/** The logged-in user's own profile - identity, role, and (for RMs) their book. */
export async function getProfile(userId) {
  const employee = await one('SELECT id, name, email, role, incentive_rate, synced_at FROM employees WHERE id = $1', [userId]);
  if (!employee) return null;

  const assignedClientCount = (await one('SELECT COUNT(*) as c FROM mappings WHERE employee_id = $1', [userId])).c;
  const credential = await one('SELECT created_at FROM credentials WHERE employee_id = $1', [userId]);

  return {
    id: employee.id,
    name: employee.name,
    email: employee.email,
    role: employee.role,
    incentiveRate: employee.incentive_rate,
    assignedClients: assignedClientCount,
    lastLogin: await getLastLogin(userId),
    accountCreatedAt: credential?.created_at ?? null,
    lastSyncedAt: employee.synced_at,
  };
}

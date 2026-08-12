import { db } from './db.js';

// Employee incentive = incentive_rate * sum(brokerage) across trades of clients
// mapped to that employee. Computed on read from the local replica - cheap given
// the data volumes here, and always consistent with whatever's currently synced.
const sql = `
SELECT e.id as employee_id, e.name, e.role, e.incentive_rate,
       COUNT(DISTINCT m.client_id) as client_count,
       COALESCE(SUM(t.brokerage), 0) as total_brokerage,
       COALESCE(SUM(t.brokerage), 0) * e.incentive_rate as incentive
FROM employees e
LEFT JOIN mappings m ON m.employee_id = e.id
LEFT JOIN trades t ON t.client_id = m.client_id
GROUP BY e.id
ORDER BY e.id
`;

export function computeAllIncentives() {
  return db.prepare(sql).all();
}

export function computeIncentiveFor(employeeId) {
  return db.prepare(sql).all().find((r) => r.employee_id === employeeId) || null;
}

import { db } from './db.js';

// Employee incentive = incentive_rate * sum(brokerage) across trades of clients
// mapped to that employee. Computed on read from the local replica - cheap given
// the data volumes here, and always consistent with whatever's currently synced.
const sql = `
SELECT e.id as employee_id, e.name, e.role, e.incentive_rate,
       COUNT(DISTINCT m.client_id) as client_count,
       COUNT(t.id) as trade_count,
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

/** Today's brokerage (and resulting incentive) across an employee's mapped clients. */
export function computeTodayFor(employeeId) {
  const today = new Date().toISOString().slice(0, 10);
  const row = db.prepare(`
    SELECT COALESCE(SUM(t.brokerage), 0) as brokerage, COUNT(t.id) as trade_count
    FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    WHERE m.employee_id = ? AND t.trade_date = ?
  `).get(employeeId, today);
  const employee = db.prepare('SELECT incentive_rate FROM employees WHERE id = ?').get(employeeId);
  const rate = employee?.incentive_rate ?? 0;
  return { brokerage: row.brokerage, tradeCount: row.trade_count, incentive: row.brokerage * rate };
}

/** Month-by-month brokerage/incentive for an employee, most recent first. */
export function computeMonthlyIncentives(employeeId, months = 6) {
  const employee = db.prepare('SELECT incentive_rate FROM employees WHERE id = ?').get(employeeId);
  const rate = employee?.incentive_rate ?? 0;
  const rows = db.prepare(`
    SELECT substr(t.trade_date, 1, 7) as month,
           COALESCE(SUM(t.brokerage), 0) as brokerage,
           COUNT(t.id) as trade_count
    FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    WHERE m.employee_id = ?
    GROUP BY month
    ORDER BY month DESC
    LIMIT ?
  `).all(employeeId, months);
  return rows.map((r) => ({ ...r, incentive: r.brokerage * rate }));
}

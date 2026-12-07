import { query, one } from './db.js';

// Incentive = incentive_rate * sum(brokerage) across trades of the clients mapped
// to that employee. Computed on read from the local replica.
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
  return query(sql);
}

export async function computeIncentiveFor(employeeId) {
  return (await query(sql)).find((r) => r.employee_id === employeeId) || null;
}

async function rateFor(employeeId) {
  const employee = await one('SELECT incentive_rate FROM employees WHERE id = $1', [employeeId]);
  return employee?.incentive_rate ?? 0;
}

/** Today's brokerage (and resulting incentive) across an employee's mapped clients. */
export async function computeTodayFor(employeeId) {
  const today = new Date().toISOString().slice(0, 10);
  const row = await one(`
    SELECT COALESCE(SUM(t.brokerage), 0) as brokerage, COUNT(t.id) as trade_count
    FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    WHERE m.employee_id = $1 AND t.trade_date = $2
  `, [employeeId, today]);
  const rate = await rateFor(employeeId);
  return { brokerage: row.brokerage, tradeCount: row.trade_count, incentive: row.brokerage * rate };
}

/** Month-by-month brokerage/incentive for an employee, most recent first. */
export async function computeMonthlyIncentives(employeeId, months = 6) {
  const rate = await rateFor(employeeId);
  const rows = await query(`
    SELECT substr(t.trade_date, 1, 7) as month,
           COALESCE(SUM(t.brokerage), 0) as brokerage,
           COUNT(t.id) as trade_count
    FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    WHERE m.employee_id = $1
    GROUP BY month
    ORDER BY month DESC
    LIMIT $2
  `, [employeeId, months]);
  return rows.map((r) => ({ ...r, incentive: r.brokerage * rate }));
}

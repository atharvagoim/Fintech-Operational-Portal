// Company-wide, enriched views used only by management screens. Every exported
// function here is wired up behind requireRole('management') in app.js -
// nothing in this file is reachable by an employee token.
import { query as run, one } from './db.js';
import { parsePagination, paginatedResponse } from './pagination.js';

export async function getClientsOverview(query) {
  const { q, segment, city, employeeId } = query;
  const { page, limit, offset } = parsePagination(query);

  const clauses = [];
  const params = {};
  if (q) { clauses.push('(c.name ILIKE @q OR c.id ILIKE @q OR c.pan ILIKE @q)'); params.q = `%${q}%`; }
  if (segment) { clauses.push('c.segment = @segment'); params.segment = segment; }
  if (city) { clauses.push('c.city = @city'); params.city = city; }
  if (employeeId) {
    clauses.push('c.id IN (SELECT client_id FROM mappings WHERE employee_id = @employeeId)');
    params.employeeId = employeeId;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = (await one(`SELECT COUNT(*) as c FROM clients c ${where}`, params)).c;

  const rows = await run(`
    SELECT
      c.*,
      (SELECT e.id FROM mappings m JOIN employees e ON e.id = m.employee_id WHERE m.client_id = c.id LIMIT 1) as assigned_employee_id,
      (SELECT e.name FROM mappings m JOIN employees e ON e.id = m.employee_id WHERE m.client_id = c.id LIMIT 1) as assigned_employee_name,
      COALESCE((SELECT SUM(t.brokerage) FROM trades t WHERE t.client_id = c.id), 0) as brokerage,
      COALESCE((SELECT COUNT(*) FROM trades t WHERE t.client_id = c.id), 0) as trade_count,
      (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) as last_activity,
      CASE
        WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) IS NULL THEN 'inactive'
        WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) >= to_char((now() AT TIME ZONE 'utc')::date - 30, 'YYYY-MM-DD') THEN 'active'
        ELSE 'dormant'
      END as status
    FROM clients c
    ${where}
    ORDER BY c.id
    LIMIT @limit OFFSET @offset
  `, { ...params, limit, offset });

  return paginatedResponse({ rows, total, page, limit });
}

export async function getEmployeesOverview(query) {
  const { q, role } = query;
  const { page, limit, offset } = parsePagination(query);

  const clauses = [];
  const params = {};
  if (q) { clauses.push('(e.name ILIKE @q OR e.id ILIKE @q OR e.email ILIKE @q)'); params.q = `%${q}%`; }
  if (role) { clauses.push('e.role = @role'); params.role = role; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = (await one(`SELECT COUNT(*) as c FROM employees e ${where}`, params)).c;

  const rows = await run(`
    SELECT
      e.id, e.name, e.email, e.role, e.incentive_rate,
      COUNT(DISTINCT m.client_id) as assigned_clients,
      COALESCE(SUM(t.brokerage), 0) as total_brokerage,
      COALESCE(SUM(t.brokerage), 0) * e.incentive_rate as total_incentive,
      COUNT(t.id) as trade_count,
      MAX(t.trade_date) as last_activity
    FROM employees e
    LEFT JOIN mappings m ON m.employee_id = e.id
    LEFT JOIN trades t ON t.client_id = m.client_id
    ${where}
    GROUP BY e.id
    ORDER BY e.id
    LIMIT @limit OFFSET @offset
  `, { ...params, limit, offset });

  const today = new Date().toISOString().slice(0, 10);
  const todayRows = await run(`
    SELECT m.employee_id, COALESCE(SUM(t.brokerage), 0) as brokerage, COUNT(t.id) as trade_count
    FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    WHERE t.trade_date = $1
    GROUP BY m.employee_id
  `, [today]);
  const byEmployee = new Map(todayRows.map((r) => [r.employee_id, r]));
  const enriched = rows.map((r) => ({
    ...r,
    today_brokerage: byEmployee.get(r.id)?.brokerage ?? 0,
    today_trade_count: byEmployee.get(r.id)?.trade_count ?? 0,
  }));

  return paginatedResponse({ rows: enriched, total, page, limit });
}

/** Employee -> assigned clients, for the Employee-Client Mapping screen. */
export async function getMappingsOverview() {
  const employees = await run("SELECT id, name, role FROM employees WHERE role = 'rm' ORDER BY id");
  const clients = await run(`
    SELECT m.employee_id, c.id, c.name, c.segment, c.city FROM clients c
    JOIN mappings m ON m.client_id = c.id
    ORDER BY c.id
  `);
  const rows = employees.map((e) => {
    const own = clients
      .filter((c) => c.employee_id === e.id)
      .map(({ id, name, segment, city }) => ({ id, name, segment, city }));
    return { employeeId: e.id, employeeName: e.name, clientCount: own.length, clients: own };
  });

  const totalMappings = (await one('SELECT COUNT(*) as c FROM mappings')).c;
  const unmappedClients = (await one('SELECT COUNT(*) as c FROM clients WHERE id NOT IN (SELECT client_id FROM mappings)')).c;

  return {
    data: rows,
    stats: {
      totalEmployees: employees.length,
      totalMappings,
      unmappedClients,
      avgClientsPerEmployee: employees.length ? Number((totalMappings / employees.length).toFixed(1)) : 0,
    },
  };
}

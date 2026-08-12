// Company-wide, enriched views used only by management screens. Every exported
// function here is wired up behind requireRole('management') in server.js -
// nothing in this file is reachable by an employee token.
import { db } from './db.js';
import { parsePagination, paginatedResponse } from './pagination.js';

export function getClientsOverview(query) {
  const { q, segment, city, employeeId } = query;
  const { page, limit, offset } = parsePagination(query);

  const clauses = [];
  const params = {};
  if (q) { clauses.push('(c.name LIKE @q OR c.id LIKE @q OR c.pan LIKE @q)'); params.q = `%${q}%`; }
  if (segment) { clauses.push('c.segment = @segment'); params.segment = segment; }
  if (city) { clauses.push('c.city = @city'); params.city = city; }
  if (employeeId) {
    clauses.push('c.id IN (SELECT client_id FROM mappings WHERE employee_id = @employeeId)');
    params.employeeId = employeeId;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = db.prepare(`SELECT COUNT(*) as c FROM clients c ${where}`).get(params).c;

  const rows = db.prepare(`
    SELECT
      c.*,
      (SELECT e.id FROM mappings m JOIN employees e ON e.id = m.employee_id WHERE m.client_id = c.id LIMIT 1) as assigned_employee_id,
      (SELECT e.name FROM mappings m JOIN employees e ON e.id = m.employee_id WHERE m.client_id = c.id LIMIT 1) as assigned_employee_name,
      COALESCE((SELECT SUM(t.brokerage) FROM trades t WHERE t.client_id = c.id), 0) as brokerage,
      COALESCE((SELECT COUNT(*) FROM trades t WHERE t.client_id = c.id), 0) as trade_count,
      (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) as last_activity,
      CASE
        WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) IS NULL THEN 'inactive'
        WHEN (SELECT MAX(t.trade_date) FROM trades t WHERE t.client_id = c.id) >= date('now', '-30 days') THEN 'active'
        ELSE 'dormant'
      END as status
    FROM clients c
    ${where}
    ORDER BY c.id
    LIMIT @limit OFFSET @offset
  `).all({ ...params, limit, offset });

  return paginatedResponse({ rows, total, page, limit });
}

export function getEmployeesOverview(query) {
  const { q, role } = query;
  const { page, limit, offset } = parsePagination(query);

  const clauses = [];
  const params = {};
  if (q) { clauses.push('(e.name LIKE @q OR e.id LIKE @q OR e.email LIKE @q)'); params.q = `%${q}%`; }
  if (role) { clauses.push('e.role = @role'); params.role = role; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = db.prepare(`SELECT COUNT(*) as c FROM employees e ${where}`).get(params).c;

  const rows = db.prepare(`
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
  `).all({ ...params, limit, offset });

  const today = new Date().toISOString().slice(0, 10);
  const todayStmt = db.prepare(`
    SELECT COALESCE(SUM(t.brokerage), 0) as brokerage, COUNT(t.id) as trade_count
    FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    WHERE m.employee_id = ? AND t.trade_date = ?
  `);
  const enriched = rows.map((r) => {
    const todayRow = todayStmt.get(r.id, today);
    return { ...r, today_brokerage: todayRow.brokerage, today_trade_count: todayRow.trade_count };
  });

  return paginatedResponse({ rows: enriched, total, page, limit });
}

/** Employee -> assigned clients, for the Employee-Client Mapping screen. */
export function getMappingsOverview() {
  const employees = db.prepare('SELECT id, name, role FROM employees WHERE role = ?').all('rm');
  const clientsByEmployee = db.prepare(`
    SELECT c.id, c.name, c.segment, c.city FROM clients c
    JOIN mappings m ON m.client_id = c.id
    WHERE m.employee_id = ?
    ORDER BY c.id
  `);
  const rows = employees.map((e) => {
    const clients = clientsByEmployee.all(e.id);
    return { employeeId: e.id, employeeName: e.name, clientCount: clients.length, clients };
  });

  const totalMappings = db.prepare('SELECT COUNT(*) as c FROM mappings').get().c;
  const unmappedClients = db.prepare(`
    SELECT COUNT(*) as c FROM clients WHERE id NOT IN (SELECT client_id FROM mappings)
  `).get().c;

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

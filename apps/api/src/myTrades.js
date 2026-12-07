import { query as run, one } from './db.js';
import { parsePagination, paginatedResponse } from './pagination.js';

const SORTABLE_COLUMNS = new Set(['trade_date', 'symbol', 'quantity', 'price', 'brokerage']);

/** Trades for the clients mapped to one employee - never a company-wide query. */
export async function getMyTrades(employeeId, query) {
  const { q, symbol, dateFrom, dateTo, sort, dir } = query;
  const { page, limit, offset } = parsePagination(query);

  const clauses = ['m.employee_id = @employeeId'];
  const params = { employeeId };
  if (q) { clauses.push('(t.symbol ILIKE @q OR t.client_id ILIKE @q OR t.id ILIKE @q)'); params.q = `%${q}%`; }
  if (symbol) { clauses.push('t.symbol = @symbol'); params.symbol = symbol; }
  if (dateFrom) { clauses.push('t.trade_date >= @dateFrom'); params.dateFrom = dateFrom; }
  if (dateTo) { clauses.push('t.trade_date <= @dateTo'); params.dateTo = dateTo; }
  const where = `WHERE ${clauses.join(' AND ')}`;

  const sortCol = SORTABLE_COLUMNS.has(sort) ? sort : 'trade_date';
  const sortDir = dir === 'asc' ? 'ASC' : 'DESC';

  const total = (await one(`
    SELECT COUNT(*) as c FROM trades t JOIN mappings m ON m.client_id = t.client_id ${where}
  `, params)).c;

  const rows = await run(`
    SELECT t.* FROM trades t
    JOIN mappings m ON m.client_id = t.client_id
    ${where}
    ORDER BY t.${sortCol} ${sortDir}
    LIMIT @limit OFFSET @offset
  `, { ...params, limit, offset });

  return paginatedResponse({ rows, total, page, limit });
}

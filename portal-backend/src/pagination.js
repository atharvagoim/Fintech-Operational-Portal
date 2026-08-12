// Shared server-side pagination helper for the list endpoints (clients, trades,
// employees). Keeps every endpoint's response shape identical:
// { data, totalRecords, totalPages, currentPage }.
export function parsePagination(query, { defaultLimit = 25, maxLimit = 200 } = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

export function paginatedResponse({ rows, total, page, limit }) {
  return {
    data: rows,
    totalRecords: total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    currentPage: page,
  };
}

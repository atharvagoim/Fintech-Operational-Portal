// Shared server-side pagination helper for the list endpoints (clients, trades,
// employees). Keeps every endpoint's response shape identical:
// { data, totalRecords, totalPages, currentPage }.
export function parsePagination(query, { defaultLimit = 25, maxLimit = 200 } = {}) {
  const parsedPage = parseInt(query.page, 10);
  const page = Math.max(1, Number.isNaN(parsedPage) ? 1 : parsedPage);
  const parsedLimit = parseInt(query.limit, 10);
  // Note: `parsedLimit || defaultLimit` would be wrong here - parseInt('0') is
  // 0, which is falsy, so that pattern silently replaces an explicit
  // ?limit=0 with the default limit instead of clamping it to 1 like every
  // other out-of-range value. Only fall back to the default when the input
  // was missing/non-numeric (NaN), and clamp everything else with Math.max.
  const limit = Math.min(maxLimit, Math.max(1, Number.isNaN(parsedLimit) ? defaultLimit : parsedLimit));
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

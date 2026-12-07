import { describe, it, expect } from 'vitest';
import { parsePagination, paginatedResponse } from '../../src/pagination.js';

describe('parsePagination()', () => {
  it('defaults to page 1, limit 25 with no query params', async () => {
    expect(parsePagination({})).toEqual({ page: 1, limit: 25, offset: 0 });
  });

  it('computes offset correctly for a given page/limit', async () => {
    expect(parsePagination({ page: '3', limit: '10' })).toEqual({ page: 3, limit: 10, offset: 20 });
  });

  it('clamps page below 1 up to 1', async () => {
    expect(parsePagination({ page: '0' }).page).toBe(1);
    expect(parsePagination({ page: '-5' }).page).toBe(1);
  });

  it('clamps limit below 1 up to 1', async () => {
    expect(parsePagination({ limit: '0' }).limit).toBe(1);
  });

  it('caps limit at the configured maximum (default 200)', async () => {
    expect(parsePagination({ limit: '99999' }).limit).toBe(200);
  });

  it('respects a custom maxLimit/defaultLimit', async () => {
    expect(parsePagination({}, { defaultLimit: 5, maxLimit: 50 }).limit).toBe(5);
    expect(parsePagination({ limit: '1000' }, { maxLimit: 50 }).limit).toBe(50);
  });

  it('falls back to defaults for non-numeric input rather than NaN', async () => {
    const result = parsePagination({ page: 'abc', limit: 'xyz' });
    expect(Number.isNaN(result.page)).toBe(false);
    expect(Number.isNaN(result.limit)).toBe(false);
    expect(result).toEqual({ page: 1, limit: 25, offset: 0 });
  });
});

describe('paginatedResponse()', () => {
  it('shapes the standard { data, totalRecords, totalPages, currentPage } envelope', async () => {
    const result = paginatedResponse({ rows: [1, 2, 3], total: 42, page: 2, limit: 10 });
    expect(result).toEqual({ data: [1, 2, 3], totalRecords: 42, totalPages: 5, currentPage: 2 });
  });

  it('totalPages is always at least 1, even with zero total records', async () => {
    const result = paginatedResponse({ rows: [], total: 0, page: 1, limit: 10 });
    expect(result.totalPages).toBe(1);
  });
});

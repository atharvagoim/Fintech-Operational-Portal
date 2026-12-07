// Safe import pipeline: validate the WHOLE batch first, then write it with one
// set-based upsert. A single statement is atomic, so readers never see a
// half-imported pull, and a rejected batch never touches the tables at all.
import { one } from './db.js';

function isNonEmptyString(v) { return typeof v === 'string' && v.trim().length > 0; }
function isFiniteNumber(v) { return typeof v === 'number' && Number.isFinite(v); }

export function validateClient(c) {
  if (!c || typeof c !== 'object') return { ok: false, reason: 'record is not an object (corrupted payload)' };
  for (const field of ['id', 'name', 'pan', 'segment', 'city', 'created_at']) {
    if (!isNonEmptyString(c[field])) return { ok: false, reason: `missing/invalid ${field}` };
  }
  return { ok: true };
}

export function validateTrade(t) {
  if (!t || typeof t !== 'object') return { ok: false, reason: 'record is not an object (corrupted payload)' };
  if (!isNonEmptyString(t.id)) return { ok: false, reason: 'missing/invalid id' };
  if (!isNonEmptyString(t.client_id)) return { ok: false, reason: 'missing/invalid client_id' };
  if (!isNonEmptyString(t.symbol)) return { ok: false, reason: 'missing/invalid symbol' };
  if (t.side !== 'BUY' && t.side !== 'SELL') return { ok: false, reason: 'side must be BUY or SELL' };
  if (!Number.isInteger(t.quantity) || t.quantity <= 0) return { ok: false, reason: 'quantity must be a positive integer' };
  if (!isFiniteNumber(t.price) || t.price <= 0) return { ok: false, reason: 'price must be a positive number' };
  if (!isFiniteNumber(t.brokerage) || t.brokerage < 0) return { ok: false, reason: 'brokerage must be a non-negative number' };
  if (!isNonEmptyString(t.trade_date)) return { ok: false, reason: 'missing/invalid trade_date' };
  return { ok: true };
}

const CLIENT_COLUMNS = { id: 'text', name: 'text', pan: 'text', segment: 'text', city: 'text', created_at: 'text' };
const TRADE_COLUMNS = {
  id: 'text', client_id: 'text', symbol: 'text', side: 'text', quantity: 'integer',
  price: 'double precision', brokerage: 'double precision', trade_date: 'text',
};

/** Bulk upsert of `rows` in one statement. Returns { inserted, updated }, where
    `updated` counts only rows whose values actually changed. */
export async function upsertRows(db, table, columns, rows, ts, keys = ['id']) {
  const names = Object.keys(columns);
  const record = names.map((n) => `${n} ${columns[n]}`).join(', ');
  const values = names.filter((n) => !keys.includes(n));
  // Key-only tables (mappings) have nothing to update.
  const updates = [...values, 'synced_at'].map((n) => `${n} = excluded.${n}`).join(', ');
  const changedOnly = values.length
    ? `WHERE (${values.map((n) => `${table}.${n}`).join(', ')}) IS DISTINCT FROM (${values.map((n) => `excluded.${n}`).join(', ')})`
    : 'WHERE FALSE';
  const result = await db.one(`
    WITH incoming AS (
      SELECT DISTINCT ON (${keys.join(', ')}) * FROM jsonb_to_recordset($1::jsonb) AS r(${record})
    ), written AS (
      INSERT INTO ${table} (${names.join(', ')}, synced_at)
      SELECT ${names.join(', ')}, $2 FROM incoming
      ON CONFLICT (${keys.join(', ')}) DO UPDATE SET ${updates}
      ${changedOnly}
      RETURNING (xmax = 0) AS is_insert
    )
    SELECT COUNT(*) FILTER (WHERE is_insert) AS inserted,
           COUNT(*) FILTER (WHERE NOT is_insert) AS updated
    FROM written
  `, [JSON.stringify(rows), ts]);
  return { inserted: result.inserted, updated: result.updated };
}

/**
 * `expectedCount` guards against a truncated ("partial response") pull: fewer
 * records than BSE said it would send rejects the batch even if each is valid.
 */
async function validateAndCommit({ table, columns, validate, rows, expectedCount, ts }) {
  const rejected = (processed, reason) => ({ committed: false, processed, inserted: 0, updated: 0, failed: processed, reason });

  if (!Array.isArray(rows)) return rejected(0, 'BSE_CORRUPTED_PAYLOAD: response was not a JSON array');
  if (expectedCount != null && rows.length !== expectedCount) {
    return rejected(rows.length, `BSE_PARTIAL_RESPONSE: expected ${expectedCount} records, received ${rows.length}`);
  }
  const invalid = rows.map(validate).filter((r) => !r.ok);
  if (invalid.length > 0) {
    return rejected(rows.length, `BSE_VALIDATION_FAILED: ${invalid.length}/${rows.length} record(s) invalid (e.g. ${invalid[0].reason})`);
  }

  const { inserted, updated } = await upsertRows({ one }, table, columns, rows, ts);
  return { committed: true, processed: rows.length, inserted, updated, failed: 0, reason: null };
}

export const stageAndCommitClients = (rows, expectedCount, ts) => validateAndCommit({
  table: 'clients', columns: CLIENT_COLUMNS, validate: validateClient, rows, expectedCount, ts,
});

export const stageAndCommitTrades = (rows, expectedCount, ts) => validateAndCommit({
  table: 'trades', columns: TRADE_COLUMNS, validate: validateTrade, rows, expectedCount, ts,
});

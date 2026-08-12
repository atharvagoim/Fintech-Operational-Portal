// Safe staging import pipeline:
//
//   Mock BSE  -->  staging table  -->  validation  -->  atomic commit  -->  production
//
// Every pull's rows land in `clients_staging` / `trades_staging` first (tagged with
// a batch id), get validated row-by-row, and only ever reach the real `clients` /
// `trades` tables if the *whole* batch is valid - copied across inside one
// transaction. If anything is wrong (a bad record, or fewer records than BSE said
// it sent), the staging rows for that batch are deleted and production is left
// exactly as it was. Readers of `clients`/`trades` can therefore never observe a
// half-imported pull, which is also what makes idempotent retries safe.
import { db, runInTransaction } from './db.js';

const upsertClient = db.prepare(`
  INSERT INTO clients (id, name, pan, segment, city, created_at, synced_at)
  VALUES (@id,@name,@pan,@segment,@city,@created_at,@synced_at)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, pan=excluded.pan, segment=excluded.segment,
    city=excluded.city, created_at=excluded.created_at, synced_at=excluded.synced_at
`);

const upsertTrade = db.prepare(`
  INSERT INTO trades (id, client_id, symbol, side, quantity, price, brokerage, trade_date, synced_at)
  VALUES (@id,@client_id,@symbol,@side,@quantity,@price,@brokerage,@trade_date,@synced_at)
  ON CONFLICT(id) DO UPDATE SET client_id=excluded.client_id, symbol=excluded.symbol, side=excluded.side,
    quantity=excluded.quantity, price=excluded.price, brokerage=excluded.brokerage,
    trade_date=excluded.trade_date, synced_at=excluded.synced_at
`);

const insertClientStaging = db.prepare(`
  INSERT INTO clients_staging (batch_id, id, name, pan, segment, city, created_at, raw, valid, reason)
  VALUES (@batch_id,@id,@name,@pan,@segment,@city,@created_at,@raw,@valid,@reason)
`);
const insertTradeStaging = db.prepare(`
  INSERT INTO trades_staging (batch_id, id, client_id, symbol, side, quantity, price, brokerage, trade_date, raw, valid, reason)
  VALUES (@batch_id,@id,@client_id,@symbol,@side,@quantity,@price,@brokerage,@trade_date,@raw,@valid,@reason)
`);

const clearClientStaging = db.prepare('DELETE FROM clients_staging WHERE batch_id = ?');
const clearTradeStaging = db.prepare('DELETE FROM trades_staging WHERE batch_id = ?');
const clientExists = db.prepare('SELECT 1 FROM clients WHERE id = ?');
const tradeExists = db.prepare('SELECT 1 FROM trades WHERE id = ?');

function isNonEmptyString(v) { return typeof v === 'string' && v.trim().length > 0; }
function isFiniteNumber(v) { return typeof v === 'number' && Number.isFinite(v); }

export function validateClient(c) {
  if (!c || typeof c !== 'object') return { ok: false, reason: 'record is not an object (corrupted payload)' };
  if (!isNonEmptyString(c.id)) return { ok: false, reason: 'missing/invalid id' };
  if (!isNonEmptyString(c.name)) return { ok: false, reason: 'missing/invalid name' };
  if (!isNonEmptyString(c.pan)) return { ok: false, reason: 'missing/invalid pan' };
  if (!isNonEmptyString(c.segment)) return { ok: false, reason: 'missing/invalid segment' };
  if (!isNonEmptyString(c.city)) return { ok: false, reason: 'missing/invalid city' };
  if (!isNonEmptyString(c.created_at)) return { ok: false, reason: 'missing/invalid created_at' };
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

/**
 * Stages, validates, and (if the whole batch is clean) atomically commits `rows`
 * into `clients`. `expectedCount`, when provided, guards against a truncated
 * ("partial response") pull - if BSE said it would send N records and we only
 * received M, the batch is rejected even if every received row is individually
 * well-formed.
 */
export function stageAndCommitClients(batchId, rows, expectedCount, ts) {
  return stageAndCommit({
    batchId, rows, expectedCount, ts,
    insertStaging: insertClientStaging,
    clearStaging: clearClientStaging,
    stagingTable: 'clients_staging',
    validate: validateClient,
    exists: clientExists,
    upsert: upsertClient,
    toStagingRow: (batch_id, c, valid, reason) => ({
      batch_id, id: c?.id ?? null, name: c?.name ?? null, pan: c?.pan ?? null,
      segment: c?.segment ?? null, city: c?.city ?? null, created_at: c?.created_at ?? null,
      raw: JSON.stringify(c ?? null), valid: valid ? 1 : 0, reason: reason ?? null,
    }),
    toProdRow: (c) => ({ ...c, synced_at: ts }),
  });
}

/** Same pipeline as stageAndCommitClients, for `trades`. */
export function stageAndCommitTrades(batchId, rows, expectedCount, ts) {
  return stageAndCommit({
    batchId, rows, expectedCount, ts,
    insertStaging: insertTradeStaging,
    clearStaging: clearTradeStaging,
    stagingTable: 'trades_staging',
    validate: validateTrade,
    exists: tradeExists,
    upsert: upsertTrade,
    toStagingRow: (batch_id, t, valid, reason) => ({
      batch_id, id: t?.id ?? null, client_id: t?.client_id ?? null, symbol: t?.symbol ?? null,
      side: t?.side ?? null, quantity: Number.isInteger(t?.quantity) ? t.quantity : null,
      price: isFiniteNumber(t?.price) ? t.price : null, brokerage: isFiniteNumber(t?.brokerage) ? t.brokerage : null,
      trade_date: t?.trade_date ?? null, raw: JSON.stringify(t ?? null), valid: valid ? 1 : 0, reason: reason ?? null,
    }),
    toProdRow: (t) => ({ ...t, synced_at: ts }),
  });
}

function stageAndCommit({ batchId, rows, expectedCount, insertStaging, clearStaging, stagingTable, validate, exists, upsert, toStagingRow, toProdRow }) {
  if (!Array.isArray(rows)) {
    return { committed: false, processed: 0, inserted: 0, updated: 0, failed: 0, reason: 'BSE_CORRUPTED_PAYLOAD: response was not a JSON array' };
  }

  // Stage: write every row we received, valid or not, so the audit trail shows
  // exactly what BSE sent even when we end up rejecting the batch.
  runInTransaction(() => {
    for (const row of rows) {
      const { ok, reason } = validate(row);
      insertStaging.run(toStagingRow(batchId, row, ok, reason));
    }
  });

  const countMismatch = expectedCount != null && rows.length !== expectedCount;
  const staged = db.prepare(`SELECT * FROM ${stagingTable} WHERE batch_id = ?`).all(batchId);
  const invalid = staged.filter((r) => !r.valid);

  if (countMismatch || invalid.length > 0) {
    clearStaging.run(batchId);
    const reason = countMismatch
      ? `BSE_PARTIAL_RESPONSE: expected ${expectedCount} records, received ${rows.length}`
      : `BSE_VALIDATION_FAILED: ${invalid.length}/${staged.length} record(s) invalid (e.g. ${invalid[0].reason})`;
    return { committed: false, processed: rows.length, inserted: 0, updated: 0, failed: staged.length, reason };
  }

  // Whole batch is clean -> atomic commit into production, then drop the staging rows.
  let inserted = 0;
  let updated = 0;
  runInTransaction(() => {
    for (const r of staged) {
      const obj = JSON.parse(r.raw);
      const already = exists.get(obj.id);
      upsert.run(toProdRow(obj));
      if (already) updated += 1; else inserted += 1;
    }
    clearStaging.run(batchId);
  });

  return { committed: true, processed: rows.length, inserted, updated, failed: 0, reason: null };
}

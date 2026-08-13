import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../../src/db.js';
import {
  validateClient, validateTrade, stageAndCommitClients, stageAndCommitTrades,
} from '../../src/staging.js';
import { resetDb, seedStandard, validClientRecord, validTradeRecord } from '../helpers/fixtures.js';

beforeEach(() => {
  resetDb();
  seedStandard();
});

describe('validateClient()', () => {
  it('accepts a well-formed client record', () => {
    expect(validateClient(validClientRecord()).ok).toBe(true);
  });

  it.each([
    ['missing id', { id: '' }],
    ['missing name', { name: '' }],
    ['missing pan', { pan: null }],
    ['missing segment', { segment: undefined }],
    ['missing city', { city: '' }],
    ['missing created_at', { created_at: '' }],
  ])('rejects a record with %s', (_label, overrides) => {
    const result = validateClient(validClientRecord(overrides));
    expect(result.ok).toBe(false);
    expect(result.reason).toEqual(expect.any(String));
  });

  it('rejects a corrupted (non-object) payload', () => {
    expect(validateClient(null).ok).toBe(false);
    expect(validateClient('a string').ok).toBe(false);
    expect(validateClient(42).ok).toBe(false);
  });
});

describe('validateTrade()', () => {
  it('accepts a well-formed trade record', () => {
    expect(validateTrade(validTradeRecord()).ok).toBe(true);
  });

  it('rejects a side other than BUY/SELL', () => {
    expect(validateTrade(validTradeRecord({ side: 'HOLD' })).ok).toBe(false);
  });

  it('rejects a zero or negative quantity', () => {
    expect(validateTrade(validTradeRecord({ quantity: 0 })).ok).toBe(false);
    expect(validateTrade(validTradeRecord({ quantity: -5 })).ok).toBe(false);
  });

  it('rejects a non-integer quantity', () => {
    expect(validateTrade(validTradeRecord({ quantity: 3.5 })).ok).toBe(false);
  });

  it('rejects a zero or negative price', () => {
    expect(validateTrade(validTradeRecord({ price: 0 })).ok).toBe(false);
    expect(validateTrade(validTradeRecord({ price: -1 })).ok).toBe(false);
  });

  it('accepts zero brokerage but rejects negative brokerage', () => {
    expect(validateTrade(validTradeRecord({ brokerage: 0 })).ok).toBe(true);
    expect(validateTrade(validTradeRecord({ brokerage: -1 })).ok).toBe(false);
  });

  it('rejects a missing trade_date', () => {
    expect(validateTrade(validTradeRecord({ trade_date: '' })).ok).toBe(false);
  });

  it('rejects a corrupted (non-object) payload', () => {
    expect(validateTrade(undefined).ok).toBe(false);
  });
});

describe('stageAndCommitClients() - happy path', () => {
  it('commits a fully valid batch into production and reports insert/update counts', () => {
    const rows = [validClientRecord({ id: 'CLNEW1' }), validClientRecord({ id: 'CLNEW2' })];
    const result = stageAndCommitClients('batch-1', rows, rows.length, new Date().toISOString());
    expect(result.committed).toBe(true);
    expect(result.inserted).toBe(2);
    expect(result.updated).toBe(0);
    expect(result.failed).toBe(0);

    const stored = db.prepare('SELECT * FROM clients WHERE id IN (?,?)').all('CLNEW1', 'CLNEW2');
    expect(stored).toHaveLength(2);
  });

  it('clears the staging rows for the batch after a successful commit', () => {
    const rows = [validClientRecord({ id: 'CLNEW3' })];
    stageAndCommitClients('batch-clear', rows, rows.length, new Date().toISOString());
    const remaining = db.prepare('SELECT * FROM clients_staging WHERE batch_id = ?').all('batch-clear');
    expect(remaining).toHaveLength(0);
  });

  it('treats a re-import of an existing client as an update, not a duplicate insert', () => {
    // CL001 already exists via seedStandard()
    const updated = validClientRecord({ id: 'CL001', name: 'Alpha Client (renamed)' });
    const result = stageAndCommitClients('batch-upd', [updated], 1, new Date().toISOString());
    expect(result.committed).toBe(true);
    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(1);

    const row = db.prepare('SELECT * FROM clients WHERE id = ?').get('CL001');
    expect(row.name).toBe('Alpha Client (renamed)');
    // still exactly one row for CL001
    const count = db.prepare('SELECT COUNT(*) as c FROM clients WHERE id = ?').get('CL001').c;
    expect(count).toBe(1);
  });
});

describe('stageAndCommitTrades() - duplicate trade prevention / UPSERT', () => {
  it('the same trade id arriving twice across two separate sync batches results in exactly one row', () => {
    const trade = validTradeRecord({ id: 'TRDUP1', brokerage: 42 });
    const r1 = stageAndCommitTrades('batch-a', [trade], 1, new Date().toISOString());
    expect(r1.committed).toBe(true);
    expect(r1.inserted).toBe(1);

    // Same trade id replayed in a later batch (e.g. a retried/re-pulled sync)
    const r2 = stageAndCommitTrades('batch-b', [trade], 1, new Date().toISOString());
    expect(r2.committed).toBe(true);
    expect(r2.inserted).toBe(0);
    expect(r2.updated).toBe(1);

    const rows = db.prepare('SELECT * FROM trades WHERE id = ?').all('TRDUP1');
    expect(rows).toHaveLength(1);
    expect(rows[0].brokerage).toBe(42);
  });

  it('replaying the same trade after a retry does not double-count brokerage in incentive totals', async () => {
    const { computeIncentiveFor } = await import('../../src/incentives.js');
    const before = computeIncentiveFor('EMP-RM1').total_brokerage;

    const trade = validTradeRecord({ id: 'TRDUP2', client_id: 'CL001', brokerage: 30 });
    stageAndCommitTrades('batch-1', [trade], 1, new Date().toISOString());
    const afterFirst = computeIncentiveFor('EMP-RM1').total_brokerage;
    expect(afterFirst).toBe(before + 30);

    // Retry replays the identical row
    stageAndCommitTrades('batch-2-retry', [trade], 1, new Date().toISOString());
    const afterRetry = computeIncentiveFor('EMP-RM1').total_brokerage;
    expect(afterRetry).toBe(afterFirst); // unchanged - not double counted
  });

  it('the same trade appearing twice within one sync batch also collapses to one row (not two inserts)', () => {
    const trade = validTradeRecord({ id: 'TRDUP3' });
    const result = stageAndCommitTrades('batch-same', [trade, { ...trade }], 2, new Date().toISOString());
    expect(result.committed).toBe(true);
    const rows = db.prepare('SELECT * FROM trades WHERE id = ?').all('TRDUP3');
    expect(rows).toHaveLength(1);
  });
});

describe('staging / partial import rollback', () => {
  it('rejects the WHOLE batch (nothing committed) when any single record fails validation', () => {
    const good = validClientRecord({ id: 'CLGOOD' });
    const bad = validClientRecord({ id: '' }); // invalid: empty id
    const result = stageAndCommitClients('batch-mixed', [good, bad], 2, new Date().toISOString());

    expect(result.committed).toBe(false);
    expect(result.reason).toMatch(/BSE_VALIDATION_FAILED/);

    // The good record must NOT have been committed either - all-or-nothing.
    const stored = db.prepare('SELECT * FROM clients WHERE id = ?').get('CLGOOD');
    expect(stored).toBeUndefined();
  });

  it('discards staging rows for a rejected batch - nothing lingers for the audit trail to leak', () => {
    const bad = validClientRecord({ id: '' });
    stageAndCommitClients('batch-discard', [bad], 1, new Date().toISOString());
    const remaining = db.prepare('SELECT * FROM clients_staging WHERE batch_id = ?').all('batch-discard');
    expect(remaining).toHaveLength(0);
  });

  it('leaves previously-committed production data completely unchanged after a failed batch', () => {
    const before = db.prepare('SELECT * FROM clients WHERE id = ?').get('CL001');
    const bad = validClientRecord({ id: 'CL001', name: 'SHOULD NOT APPLY', pan: '' }); // invalid pan
    const result = stageAndCommitClients('batch-should-fail', [bad], 1, new Date().toISOString());
    expect(result.committed).toBe(false);

    const after = db.prepare('SELECT * FROM clients WHERE id = ?').get('CL001');
    expect(after).toEqual(before);
  });

  it('rejects a batch that is short of the expected record count (partial/truncated response)', () => {
    const rows = [validClientRecord({ id: 'CLSHORT' })];
    // BSE said it would send 5, we only got 1 -> reject even though the 1 we got is valid
    const result = stageAndCommitClients('batch-short', rows, 5, new Date().toISOString());
    expect(result.committed).toBe(false);
    expect(result.reason).toMatch(/BSE_PARTIAL_RESPONSE/);
    const stored = db.prepare('SELECT * FROM clients WHERE id = ?').get('CLSHORT');
    expect(stored).toBeUndefined();
  });

  it('rejects a batch whose payload is not an array at all (corrupted response)', () => {
    const result = stageAndCommitClients('batch-corrupt', { not: 'an array' }, null, new Date().toISOString());
    expect(result.committed).toBe(false);
    expect(result.reason).toMatch(/BSE_CORRUPTED_PAYLOAD/);
  });

  it('a large batch with one bad record deep inside still rolls back entirely', () => {
    const rows = Array.from({ length: 500 }, (_, i) => validClientRecord({ id: `CLBULK${i}` }));
    rows[321] = validClientRecord({ id: 'CLBULK321', city: '' }); // invalid, buried in the middle
    const result = stageAndCommitClients('batch-bulk', rows, rows.length, new Date().toISOString());
    expect(result.committed).toBe(false);

    const anyCommitted = db.prepare("SELECT COUNT(*) as c FROM clients WHERE id LIKE 'CLBULK%'").get().c;
    expect(anyCommitted).toBe(0);
  });
});

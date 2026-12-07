import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../helpers/db.js';
import {
  validateClient, validateTrade, stageAndCommitClients, stageAndCommitTrades,
} from '../../src/staging.js';
import { resetDb, seedStandard, validClientRecord, validTradeRecord } from '../helpers/fixtures.js';

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

describe('validateClient()', () => {
  it('accepts a well-formed client record', async () => {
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

  it('rejects a corrupted (non-object) payload', async () => {
    expect(validateClient(null).ok).toBe(false);
    expect(validateClient('a string').ok).toBe(false);
    expect(validateClient(42).ok).toBe(false);
  });
});

describe('validateTrade()', () => {
  it('accepts a well-formed trade record', async () => {
    expect(validateTrade(validTradeRecord()).ok).toBe(true);
  });

  it('rejects a side other than BUY/SELL', async () => {
    expect(validateTrade(validTradeRecord({ side: 'HOLD' })).ok).toBe(false);
  });

  it('rejects a zero or negative quantity', async () => {
    expect(validateTrade(validTradeRecord({ quantity: 0 })).ok).toBe(false);
    expect(validateTrade(validTradeRecord({ quantity: -5 })).ok).toBe(false);
  });

  it('rejects a non-integer quantity', async () => {
    expect(validateTrade(validTradeRecord({ quantity: 3.5 })).ok).toBe(false);
  });

  it('rejects a zero or negative price', async () => {
    expect(validateTrade(validTradeRecord({ price: 0 })).ok).toBe(false);
    expect(validateTrade(validTradeRecord({ price: -1 })).ok).toBe(false);
  });

  it('accepts zero brokerage but rejects negative brokerage', async () => {
    expect(validateTrade(validTradeRecord({ brokerage: 0 })).ok).toBe(true);
    expect(validateTrade(validTradeRecord({ brokerage: -1 })).ok).toBe(false);
  });

  it('rejects a missing trade_date', async () => {
    expect(validateTrade(validTradeRecord({ trade_date: '' })).ok).toBe(false);
  });

  it('rejects a corrupted (non-object) payload', async () => {
    expect(validateTrade(undefined).ok).toBe(false);
  });
});

describe('stageAndCommitClients() - happy path', () => {
  it('commits a fully valid batch into production and reports insert/update counts', async () => {
    const rows = [validClientRecord({ id: 'CLNEW1' }), validClientRecord({ id: 'CLNEW2' })];
    const result = await stageAndCommitClients(rows, rows.length, new Date().toISOString());
    expect(result.committed).toBe(true);
    expect(result.inserted).toBe(2);
    expect(result.updated).toBe(0);
    expect(result.failed).toBe(0);

    const stored = await db.prepare('SELECT * FROM clients WHERE id IN (?,?)').all('CLNEW1', 'CLNEW2');
    expect(stored).toHaveLength(2);
  });

  it('treats a re-import of an existing client as an update, not a duplicate insert', async () => {
    // CL001 already exists via seedStandard()
    const updated = validClientRecord({ id: 'CL001', name: 'Alpha Client (renamed)' });
    const result = await stageAndCommitClients([updated], 1, new Date().toISOString());
    expect(result.committed).toBe(true);
    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(1);

    const row = await db.prepare('SELECT * FROM clients WHERE id = ?').get('CL001');
    expect(row.name).toBe('Alpha Client (renamed)');
    // still exactly one row for CL001
    const count = (await db.prepare('SELECT COUNT(*) as c FROM clients WHERE id = ?').get('CL001')).c;
    expect(count).toBe(1);
  });
});

describe('stageAndCommitTrades() - duplicate trade prevention / UPSERT', () => {
  it('the same trade id arriving twice across two separate sync batches results in exactly one row', async () => {
    const trade = validTradeRecord({ id: 'TRDUP1', brokerage: 42 });
    const r1 = await stageAndCommitTrades([trade], 1, new Date().toISOString());
    expect(r1.committed).toBe(true);
    expect(r1.inserted).toBe(1);

    // Same trade id replayed in a later batch (e.g. a retried/re-pulled sync)
    const r2 = await stageAndCommitTrades([trade], 1, new Date().toISOString());
    expect(r2.committed).toBe(true);
    expect(r2.inserted).toBe(0);
    expect(r2.updated).toBe(0); // identical, so the row is not rewritten

    const r3 = await stageAndCommitTrades([{ ...trade, price: 101 }], 1, new Date().toISOString());
    expect(r3.updated).toBe(1);

    const rows = await db.prepare('SELECT * FROM trades WHERE id = ?').all('TRDUP1');
    expect(rows).toHaveLength(1);
    expect(rows[0].brokerage).toBe(42);
  });

  it('replaying the same trade after a retry does not double-count brokerage in incentive totals', async () => {
    const { computeIncentiveFor } = await import('../../src/incentives.js');
    const before = (await computeIncentiveFor('EMP-RM1')).total_brokerage;

    const trade = validTradeRecord({ id: 'TRDUP2', client_id: 'CL001', brokerage: 30 });
    await stageAndCommitTrades([trade], 1, new Date().toISOString());
    const afterFirst = (await computeIncentiveFor('EMP-RM1')).total_brokerage;
    expect(afterFirst).toBe(before + 30);

    // Retry replays the identical row
    await stageAndCommitTrades([trade], 1, new Date().toISOString());
    const afterRetry = (await computeIncentiveFor('EMP-RM1')).total_brokerage;
    expect(afterRetry).toBe(afterFirst); // unchanged - not double counted
  });

  it('the same trade appearing twice within one sync batch also collapses to one row (not two inserts)', async () => {
    const trade = validTradeRecord({ id: 'TRDUP3' });
    const result = await stageAndCommitTrades([trade, { ...trade }], 2, new Date().toISOString());
    expect(result.committed).toBe(true);
    const rows = await db.prepare('SELECT * FROM trades WHERE id = ?').all('TRDUP3');
    expect(rows).toHaveLength(1);
  });
});

describe('staging / partial import rollback', () => {
  it('rejects the WHOLE batch (nothing committed) when any single record fails validation', async () => {
    const good = validClientRecord({ id: 'CLGOOD' });
    const bad = validClientRecord({ id: '' }); // invalid: empty id
    const result = await stageAndCommitClients([good, bad], 2, new Date().toISOString());

    expect(result.committed).toBe(false);
    expect(result.reason).toMatch(/BSE_VALIDATION_FAILED/);

    // The good record must NOT have been committed either - all-or-nothing.
    const stored = await db.prepare('SELECT * FROM clients WHERE id = ?').get('CLGOOD');
    expect(stored).toBeUndefined();
  });

  it('leaves previously-committed production data completely unchanged after a failed batch', async () => {
    const before = await db.prepare('SELECT * FROM clients WHERE id = ?').get('CL001');
    const bad = validClientRecord({ id: 'CL001', name: 'SHOULD NOT APPLY', pan: '' }); // invalid pan
    const result = await stageAndCommitClients([bad], 1, new Date().toISOString());
    expect(result.committed).toBe(false);

    const after = await db.prepare('SELECT * FROM clients WHERE id = ?').get('CL001');
    expect(after).toEqual(before);
  });

  it('rejects a batch that is short of the expected record count (partial/truncated response)', async () => {
    const rows = [validClientRecord({ id: 'CLSHORT' })];
    // BSE said it would send 5, we only got 1 -> reject even though the 1 we got is valid
    const result = await stageAndCommitClients(rows, 5, new Date().toISOString());
    expect(result.committed).toBe(false);
    expect(result.reason).toMatch(/BSE_PARTIAL_RESPONSE/);
    const stored = await db.prepare('SELECT * FROM clients WHERE id = ?').get('CLSHORT');
    expect(stored).toBeUndefined();
  });

  it('rejects a batch whose payload is not an array at all (corrupted response)', async () => {
    const result = await stageAndCommitClients({ not: 'an array' }, null, new Date().toISOString());
    expect(result.committed).toBe(false);
    expect(result.reason).toMatch(/BSE_CORRUPTED_PAYLOAD/);
  });

  it('a large batch with one bad record deep inside still rolls back entirely', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => validClientRecord({ id: `CLBULK${i}` }));
    rows[321] = validClientRecord({ id: 'CLBULK321', city: '' }); // invalid, buried in the middle
    const result = await stageAndCommitClients(rows, rows.length, new Date().toISOString());
    expect(result.committed).toBe(false);

    const anyCommitted = (await db.prepare("SELECT COUNT(*) as c FROM clients WHERE id LIKE 'CLBULK%'").get()).c;
    expect(anyCommitted).toBe(0);
  });
});

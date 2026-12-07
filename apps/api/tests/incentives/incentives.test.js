import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../helpers/db.js';
import {
  computeAllIncentives, computeIncentiveFor, computeTodayFor, computeMonthlyIncentives,
} from '../../src/incentives.js';
import { resetDb, seedStandard, seedEmployees, FIXTURE } from '../helpers/fixtures.js';

describe('incentive calculations - standard fixture', () => {
  beforeEach(async () => {
    await resetDb();
    await seedStandard();
  });

  it('computes correct total brokerage and incentive per employee (multiple employees, multiple clients)', async () => {
    const rm1 = await computeIncentiveFor('EMP-RM1');
    expect(rm1.total_brokerage).toBe(175); // 100 + 50 + 25 across CL001/CL002
    expect(rm1.incentive).toBeCloseTo(17.5, 5); // 175 * 0.1
    expect(rm1.client_count).toBe(2);
    expect(rm1.trade_count).toBe(3);

    const rm2 = await computeIncentiveFor('EMP-RM2');
    expect(rm2.total_brokerage).toBe(200);
    expect(rm2.incentive).toBeCloseTo(10, 5); // 200 * 0.05
    expect(rm2.client_count).toBe(1);
  });

  it('computeAllIncentives returns one deterministic row per employee, management included at zero', async () => {
    const all = await computeAllIncentives();
    expect(all).toHaveLength(3);
    const mgmt = all.find((r) => r.employee_id === 'EMP-MGMT');
    expect(mgmt.total_brokerage).toBe(0);
    expect(mgmt.incentive).toBe(0);
  });

  it('is deterministic - calling it twice with no data changes yields identical results', async () => {
    const first = await computeAllIncentives();
    const second = await computeAllIncentives();
    expect(second).toEqual(first);
  });

  it('computeTodayFor sums only today-dated trades for that employee', async () => {
    const today = await computeTodayFor('EMP-RM1');
    expect(today.brokerage).toBe(175); // all seeded trades are dated today
    expect(today.tradeCount).toBe(3);
    expect(today.incentive).toBeCloseTo(17.5, 5);
  });

  it('computeMonthlyIncentives groups by month and computes incentive per month', async () => {
    const months = await computeMonthlyIncentives('EMP-RM1', 12);
    expect(months.length).toBeGreaterThan(0);
    const thisMonth = months[0];
    expect(thisMonth.brokerage).toBe(175);
    expect(thisMonth.incentive).toBeCloseTo(17.5, 5);
  });

  it('an employee with no clients/trades has zero brokerage and zero incentive, not null/NaN', async () => {
    const ts = new Date().toISOString();
    await db.prepare('INSERT INTO employees (id,name,email,role,incentive_rate,synced_at) VALUES (?,?,?,?,?,?)')
      .run('EMP-EMPTY', 'Empty RM', 'empty@vexafintech.ai', 'rm', 0.08, ts);
    const row = await computeIncentiveFor('EMP-EMPTY');
    expect(row.total_brokerage).toBe(0);
    expect(row.incentive).toBe(0);
    expect(row.trade_count).toBe(0);
    expect(Number.isNaN(row.incentive)).toBe(false);
  });

  it('computeIncentiveFor returns null for an employee id that does not exist', async () => {
    expect(await computeIncentiveFor('EMP-GHOST')).toBeNull();
  });

  it('adding a zero-brokerage trade does not change total incentive', async () => {
    const before = (await computeIncentiveFor('EMP-RM1')).incentive;
    await db.prepare(`
      INSERT INTO trades (id,client_id,symbol,side,quantity,price,brokerage,trade_date,synced_at)
      VALUES ('TRZERO','CL001','TCS','BUY',1,100,0,?,?)
    `).run(new Date().toISOString().slice(0, 10), new Date().toISOString());
    const after = (await computeIncentiveFor('EMP-RM1')).incentive;
    expect(after).toBe(before);
  });
});

describe('incentive calculations - empty state (no employees/clients/trades at all)', () => {
  beforeEach(async () => { await resetDb(); });

  it('computeAllIncentives returns an empty array, not an error', async () => {
    expect(await computeAllIncentives()).toEqual([]);
  });

  it('computeIncentiveFor returns null when there are no employees', async () => {
    expect(await computeIncentiveFor('EMP-ANYTHING')).toBeNull();
  });
});

describe('incentive calculations - large dataset', () => {
  beforeEach(async () => {
    await resetDb();
    await seedEmployees();
  });

  it('sums correctly across many clients and trades for one employee', async () => {
    const ts = new Date().toISOString();
    const today = ts.slice(0, 10);
    const insClient = db.prepare('INSERT INTO clients (id,name,pan,segment,city,created_at,synced_at) VALUES (@id,@name,@pan,@segment,@city,@created_at,@synced_at)');
    const insMapping = db.prepare('INSERT INTO mappings (employee_id,client_id,synced_at) VALUES (?,?,?)');
    const insTrade = db.prepare('INSERT INTO trades (id,client_id,symbol,side,quantity,price,brokerage,trade_date,synced_at) VALUES (@id,@client_id,@symbol,@side,@quantity,@price,@brokerage,@trade_date,@synced_at)');

    const CLIENT_COUNT = 100;
    const TRADES_PER_CLIENT = 10;
    let expectedTotal = 0;
    for (let c = 0; c < CLIENT_COUNT; c++) {
      const clientId = `BULK${c}`;
      await insClient.run({ id: clientId, name: `Bulk ${c}`, pan: `BULK${c}PAN`, segment: 'Equity', city: 'Mumbai', created_at: ts, synced_at: ts });
      await insMapping.run(FIXTURE.rm1.id, clientId, ts);
      for (let t = 0; t < TRADES_PER_CLIENT; t++) {
        const brokerage = 1.5;
        await insTrade.run({ id: `BULK${c}-${t}`, client_id: clientId, symbol: 'TCS', side: 'BUY', quantity: 1, price: 100, brokerage, trade_date: today, synced_at: ts });
        expectedTotal += brokerage;
      }
    }

    const row = await computeIncentiveFor(FIXTURE.rm1.id);
    expect(row.trade_count).toBe(CLIENT_COUNT * TRADES_PER_CLIENT);
    expect(row.total_brokerage).toBeCloseTo(expectedTotal, 5);
    expect(row.incentive).toBeCloseTo(expectedTotal * FIXTURE.rm1.incentive_rate, 5);
  });
});

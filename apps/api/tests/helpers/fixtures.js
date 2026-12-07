// Deterministic seed data + reset helpers shared by every test file.
import { db } from './db.js';
import { hashPassword } from '../../src/auth.js';

export const FIXTURE = {
  management: { id: 'EMP-MGMT', name: 'Priya Manager', email: 'priya@vexafintech.ai', role: 'management', incentive_rate: 0 },
  rm1: { id: 'EMP-RM1', name: 'Arjun RM', email: 'arjun@vexafintech.ai', role: 'rm', incentive_rate: 0.1 },
  rm2: { id: 'EMP-RM2', name: 'Neha RM', email: 'neha@vexafintech.ai', role: 'rm', incentive_rate: 0.05 },
  password: 'password123',
};

/** Wipes all data and rewinds the sync engine. */
export async function resetDb() {
  for (const table of ['trades', 'clients', 'mappings', 'employees', 'credentials', 'sync_runs']) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
  await db.prepare(`
    UPDATE sync_state SET status='idle', last_success_at=NULL, last_attempt_at=NULL,
      last_error=NULL, consecutive_failures=0, current_job_id=NULL, last_changed_at=NULL,
      pending=FALSE, attempt=0, job_started_at=NULL, check_after=0
  `).run();
  await db.prepare(`
    UPDATE sync_control SET paused=FALSE, cycle_trigger=NULL, lock_token=NULL, locked_until=0, last_finished_at=0
  `).run();
}

/** Inserts the three fixture employees (with a known-password credential for each), no clients/trades yet. */
export async function seedEmployees() {
  const insEmp = db.prepare('INSERT INTO employees (id,name,email,role,incentive_rate,synced_at) VALUES (@id,@name,@email,@role,@incentive_rate,@synced_at)');
  const insCred = db.prepare('INSERT INTO credentials (employee_id, password_hash, created_at) VALUES (?,?,?)');
  const ts = new Date().toISOString();
  const passwordHash = hashPassword(FIXTURE.password);
  for (const emp of [FIXTURE.management, FIXTURE.rm1, FIXTURE.rm2]) {
    await insEmp.run({ ...emp, synced_at: ts });
    await insCred.run(emp.id, passwordHash, ts);
  }
}

/**
 * Full standard fixture: employees + two clients under rm1, one under rm2,
 * with a small deterministic set of trades so incentive/brokerage math has a
 * known expected answer in every test that uses it.
 *
 *   rm1 (rate 0.1): CL001 (2 trades: 100 + 50 brokerage), CL002 (1 trade: 25 brokerage)
 *                   -> total brokerage 175, incentive 17.5
 *   rm2 (rate 0.05): CL003 (1 trade: 200 brokerage)
 *                   -> total brokerage 200, incentive 10
 */
export async function seedStandard() {
  await seedEmployees();
  const ts = new Date().toISOString();
  const insClient = db.prepare('INSERT INTO clients (id,name,pan,segment,city,created_at,synced_at) VALUES (@id,@name,@pan,@segment,@city,@created_at,@synced_at)');
  const insMapping = db.prepare('INSERT INTO mappings (employee_id,client_id,synced_at) VALUES (?,?,?)');
  const insTrade = db.prepare('INSERT INTO trades (id,client_id,symbol,side,quantity,price,brokerage,trade_date,synced_at) VALUES (@id,@client_id,@symbol,@side,@quantity,@price,@brokerage,@trade_date,@synced_at)');

  const today = new Date().toISOString().slice(0, 10);

  await insClient.run({ id: 'CL001', name: 'Alpha Client', pan: 'ABCDE1234F', segment: 'Equity', city: 'Mumbai', created_at: ts, synced_at: ts });
  await insClient.run({ id: 'CL002', name: 'Beta Client', pan: 'BBCDE1234F', segment: 'F&O', city: 'Pune', created_at: ts, synced_at: ts });
  await insClient.run({ id: 'CL003', name: 'Gamma Client', pan: 'CBCDE1234F', segment: 'Equity', city: 'Delhi', created_at: ts, synced_at: ts });

  await insMapping.run('EMP-RM1', 'CL001', ts);
  await insMapping.run('EMP-RM1', 'CL002', ts);
  await insMapping.run('EMP-RM2', 'CL003', ts);

  await insTrade.run({ id: 'TR001', client_id: 'CL001', symbol: 'TCS', side: 'BUY', quantity: 10, price: 100, brokerage: 100, trade_date: today, synced_at: ts });
  await insTrade.run({ id: 'TR002', client_id: 'CL001', symbol: 'INFY', side: 'SELL', quantity: 5, price: 50, brokerage: 50, trade_date: today, synced_at: ts });
  await insTrade.run({ id: 'TR003', client_id: 'CL002', symbol: 'TCS', side: 'BUY', quantity: 2, price: 250, brokerage: 25, trade_date: today, synced_at: ts });
  await insTrade.run({ id: 'TR004', client_id: 'CL003', symbol: 'RELIANCE', side: 'BUY', quantity: 20, price: 100, brokerage: 200, trade_date: today, synced_at: ts });

  return { today };
}

export function validClientRecord(overrides = {}) {
  return {
    id: 'CLX01', name: 'Test Client', pan: 'ZZCDE1234Z', segment: 'Equity', city: 'Mumbai',
    created_at: new Date().toISOString(), ...overrides,
  };
}

export function validTradeRecord(overrides = {}) {
  return {
    id: 'TRX01', client_id: 'CL001', symbol: 'TCS', side: 'BUY', quantity: 10, price: 100, brokerage: 5,
    trade_date: new Date().toISOString().slice(0, 10), ...overrides,
  };
}

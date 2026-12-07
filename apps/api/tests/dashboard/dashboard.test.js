import { describe, it, expect, beforeEach } from 'vitest';
import { getManagementDashboard, getEmployeeDashboard } from '../../src/dashboard.js';
import { resetDb, seedStandard } from '../helpers/fixtures.js';
import { recordSyncRun } from '../../src/syncHistory.js';

beforeEach(async () => {
  await resetDb();
  await seedStandard();
});

describe('getManagementDashboard()', () => {
  it('reports organization-wide totals across all employees/clients/trades', async () => {
    const dash = await getManagementDashboard();
    expect(dash.totals.clients).toBe(3);
    expect(dash.totals.trades).toBe(4);
    expect(dash.totals.employees).toBe(3);
    expect(dash.totals.brokerage).toBe(375); // 175 (rm1) + 200 (rm2)
    expect(dash.totals.incentives).toBeCloseTo(27.5, 5); // 17.5 + 10
  });

  it("today's brokerage/trade counts reflect every employee's book, not just one", async () => {
    const dash = await getManagementDashboard();
    expect(dash.today.trades).toBe(4);
    expect(dash.today.brokerage).toBe(375);
  });

  it('includes sync status/metrics and a system health verdict', async () => {
    await recordSyncRun({
      resource: 'trades', trigger: 'auto', status: 'success',
      startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
    });
    const dash = await getManagementDashboard();
    expect(dash.sync).toBeDefined();
    expect(dash.systemHealth).toBe('healthy');
  });

  it('flags degraded/unhealthy status when a meaningful share of runs have failed', async () => {
    const startedAt = new Date().toISOString();
    const endedAt = new Date().toISOString();
    await recordSyncRun({ resource: 'trades', trigger: 'auto', status: 'failed', startedAt, endedAt });
    await recordSyncRun({ resource: 'trades', trigger: 'auto', status: 'failed', startedAt, endedAt });
    await recordSyncRun({ resource: 'trades', trigger: 'auto', status: 'failed', startedAt, endedAt });
    const dash = await getManagementDashboard();
    expect(dash.systemHealth).toBe('unhealthy');
  });

  it('includes chart data (revenue trend, top symbols, client status breakdown)', async () => {
    const dash = await getManagementDashboard();
    expect(Array.isArray(dash.charts.revenueTrend)).toBe(true);
    expect(dash.charts.revenueTrend.length).toBe(14); // last 14 days
    expect(Array.isArray(dash.charts.topSymbols)).toBe(true);
    expect(dash.charts.clientStatus).toEqual(expect.objectContaining({ active: expect.any(Number) }));
  });

  it('client status breakdown counts every client exactly once across active/dormant/inactive', async () => {
    const dash = await getManagementDashboard();
    const { active, dormant, inactive } = dash.charts.clientStatus;
    expect(active + dormant + inactive).toBe(3);
  });
});

describe('getEmployeeDashboard() - scoping', () => {
  it("shows only the requesting employee's assigned clients and incentive", async () => {
    const dash = await getEmployeeDashboard('EMP-RM1');
    expect(dash.assignedClients).toBe(2);
    expect(dash.myIncentive).toBeCloseTo(17.5, 5);
    expect(dash.totalBrokerage).toBe(175);
  });

  it('never includes another employee totals - two employees see different numbers from the same DB', async () => {
    const rm1 = await getEmployeeDashboard('EMP-RM1');
    const rm2 = await getEmployeeDashboard('EMP-RM2');
    expect(rm1.myIncentive).not.toBe(rm2.myIncentive);
    expect(rm1.assignedClients).not.toBe(rm2.assignedClients);
    expect(rm1.totalBrokerage).toBe(175);
    expect(rm2.totalBrokerage).toBe(200);
  });

  it("recentTrades only contains trades belonging to the employee's own clients", async () => {
    const dash = await getEmployeeDashboard('EMP-RM1');
    const tradeClientIds = dash.recentTrades.map((t) => t.client_id);
    expect(tradeClientIds.every((id) => ['CL001', 'CL002'].includes(id))).toBe(true);
    expect(tradeClientIds).not.toContain('CL003'); // belongs to rm2
  });

  it("recentClientActivity only contains the employee's mapped clients", async () => {
    const dash = await getEmployeeDashboard('EMP-RM2');
    const ids = dash.recentClientActivity.map((c) => c.id);
    expect(ids).toEqual(['CL003']);
  });

  it('charts are scoped to the employee (top symbols/revenue trend never leak another book)', async () => {
    const rm2 = await getEmployeeDashboard('EMP-RM2');
    // rm2 only has RELIANCE trades in the fixture
    expect(rm2.charts.topSymbols.every((s) => s.symbol === 'RELIANCE')).toBe(true);
  });

  it('an employee with zero assigned clients gets a well-formed dashboard with zeros, not an error', async () => {
    const { db } = await import('../helpers/db.js');
    const ts = new Date().toISOString();
    await db.prepare('INSERT INTO employees (id,name,email,role,incentive_rate,synced_at) VALUES (?,?,?,?,?,?)')
      .run('EMP-LONELY', 'Lonely RM', 'lonely@vexafintech.ai', 'rm', 0.07, ts);

    const dash = await getEmployeeDashboard('EMP-LONELY');
    expect(dash.assignedClients).toBe(0);
    expect(dash.myIncentive).toBe(0);
    expect(dash.totalBrokerage).toBe(0);
    expect(dash.recentTrades).toEqual([]);
    expect(dash.recentClientActivity).toEqual([]);
  });
});

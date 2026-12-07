import { useState } from 'react';
import { api } from '../api';
import { refreshSync } from '../useLiveSync';
import { useDashboard, refreshDashboard } from '../useDashboard';
import { ChartCard, StatusDonut, DurationBars, StatList } from '../charts/Charts';
import { PortfolioStrip, BrokerageCard, SymbolList } from '../DashboardParts';
import { fmtINR, fmtMs, fmtTime, weekChange } from '../format';

const HEALTH_LABEL = { healthy: 'Healthy', degraded: 'Degraded', unhealthy: 'Unhealthy' };

// The company-wide enterprise dashboard - management only (the backend refuses
// this data to an employee token regardless of what tab the frontend renders).
export default function ManagementDashboard() {
  const data = useDashboard();
  const [actionMessage, setActionMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function runAction(fn, successMsg) {
    setBusy(true);
    setActionMessage('');
    try {
      const res = await fn();
      setActionMessage(res?.message || successMsg);
    } catch (err) {
      setActionMessage(err.message);
    } finally {
      setBusy(false);
      await refreshSync(); // starts a queued cycle
      refreshDashboard();
    }
  }

  if (!data) return <p>Loading dashboard…</p>;

  const { totals, today, sync, recentActivity, systemHealth, charts } = data;

  const trend = charts?.revenueTrend ?? [];
  const tiles = [
    {
      icon: 'rupee', title: 'Brokerage', spark: trend.map((d) => d.brokerage),
      rows: [['Today', fmtINR(today.brokerage)], ['This week', weekChange(trend)]],
    },
    {
      icon: 'trades', title: 'Trades', spark: trend.map((d) => d.trades),
      rows: [['Total', totals.trades.toLocaleString('en-IN')], ['Today', today.trades]],
    },
    {
      icon: 'users', title: 'Clients',
      rows: [['Total', totals.clients], ['Active', charts?.clientStatus.active ?? 0]],
    },
    {
      icon: 'gift', title: 'Incentives',
      rows: [['Total', fmtINR(totals.incentives)], ['Employees', totals.employees]],
    },
  ];

  return (
    <div className="dashboard">
      <div className="section-head">
        <h2>Company Overview</h2>
        <p className={`health-banner health-${systemHealth}`}>System health: {HEALTH_LABEL[systemHealth] || systemHealth}</p>
      </div>

      <PortfolioStrip tiles={tiles} />

      {charts && (
        <div className="dash-grid">
          <BrokerageCard title="Company brokerage" subtitle="All clients" data={trend} />
          <SymbolList symbols={charts.topSymbols} />
        </div>
      )}

      <div className="dash-columns">
        <div className="card">
          <h4>Recent sync jobs</h4>
          <table className="table-compact">
            <thead><tr><th>Started</th><th>Resource</th><th>Status</th><th>Duration</th></tr></thead>
            <tbody>
              {sync.recentJobs.map((r) => (
                <tr key={r.id} className={r.status === 'failed' ? 'row-failed' : ''}>
                  <td>{new Date(r.started_at).toLocaleTimeString()}</td><td>{r.resource}</td><td>{r.status}</td><td>{fmtMs(r.duration_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h4>Recent trades</h4>
          <table className="table-compact">
            <thead><tr><th>Date</th><th>Client</th><th>Symbol</th><th>Brokerage</th></tr></thead>
            <tbody>
              {recentActivity.trades.map((t) => (
                <tr key={t.id}><td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>{fmtINR(t.brokerage, 2)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {charts && (
        <div className="dash-columns">
          <ChartCard title="Client mix" subtitle="By activity status">
            <StatusDonut data={charts.clientStatus} />
          </ChartCard>
          <ChartCard title="Sync duration" subtitle={`Last ${charts.syncDurationTrend.length} runs`}>
            <DurationBars data={charts.syncDurationTrend} />
          </ChartCard>
        </div>
      )}

      <div className="dash-columns">
        <div className="card">
          <h4>Sync administration</h4>
          <div className="admin-actions stacked">
            <div className="filters">
              <button disabled={busy} onClick={() => runAction(api.triggerSync, 'Sync started.')}>Trigger sync now</button>
              <button disabled={busy} onClick={() => runAction(api.pauseSync, 'Automatic sync paused.')}>Pause automatic sync</button>
              <button disabled={busy} onClick={() => runAction(api.resumeSync, 'Automatic sync resumed.')}>Resume automatic sync</button>
            </div>
            {actionMessage && <p className="hint">{actionMessage}</p>}
          </div>
        </div>

        <div className="card">
          <h4>Sync health</h4>
          <StatList
            items={[
              { label: 'Current status', value: sync.currentSyncStatus },
              { label: 'Last successful sync', value: fmtTime(sync.lastSuccessfulSync?.ended_at) },
              { label: 'Failed syncs', value: sync.failedRuns },
              { label: 'Retry count (last run)', value: sync.retryCount },
              { label: 'Avg sync duration', value: fmtMs(sync.avgSyncDurationMs) },
              { label: 'Rows imported', value: sync.rowsImported },
              { label: 'Rows updated', value: sync.rowsUpdated },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

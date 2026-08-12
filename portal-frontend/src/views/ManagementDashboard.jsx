import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { ChartCard, TrendChart, BarList, StatusDonut, DurationBars } from '../charts/Charts';

function StatCard({ label, value }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function fmtMs(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function fmtTime(iso) {
  return iso ? new Date(iso).toLocaleString() : 'never';
}

const HEALTH_LABEL = { healthy: 'Healthy', degraded: 'Degraded', unhealthy: 'Unhealthy' };

// The company-wide enterprise dashboard - management only (the backend refuses
// this data to an employee token regardless of what tab the frontend renders).
export default function ManagementDashboard() {
  const [data, setData] = useState(null);
  const [actionMessage, setActionMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api.dashboard().then(setData).catch(() => {}); }, []);

  useEffect(load, [load]);
  useEffect(() => {
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [load]);
  useLiveSync(() => load());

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
      load();
    }
  }

  if (!data) return <p>Loading dashboard…</p>;

  const { totals, today, sync, recentActivity, systemHealth, charts } = data;

  return (
    <div>
      <h2>Dashboard</h2>
      <p className={`health-banner health-${systemHealth}`}>System health: {HEALTH_LABEL[systemHealth] || systemHealth}</p>

      <div className="stat-grid">
        <StatCard label="Total Clients" value={totals.clients} />
        <StatCard label="Total Employees" value={totals.employees} />
        <StatCard label="Total Trades" value={totals.trades} />
        <StatCard label="Today's Brokerage" value={`₹${today.brokerage.toLocaleString()}`} />
        <StatCard label="Total Incentives" value={`₹${totals.incentives.toLocaleString()}`} />
        <StatCard label="Today's Trades" value={today.trades} />
      </div>

      <h3>Sync health</h3>
      <div className="stat-grid">
        <StatCard label="Current Sync Status" value={sync.currentSyncStatus} />
        <StatCard label="Last Successful Sync" value={fmtTime(sync.lastSuccessfulSync?.ended_at)} />
        <StatCard label="Failed Syncs" value={sync.failedRuns} />
        <StatCard label="Retry Count (last run)" value={sync.retryCount} />
        <StatCard label="Avg Sync Duration" value={fmtMs(sync.avgSyncDurationMs)} />
        <StatCard label="Rows Imported" value={sync.rowsImported} />
        <StatCard label="Rows Updated" value={sync.rowsUpdated} />
      </div>

      {charts && (
        <>
          <h3>Analytics</h3>
          <div className="chart-grid">
            <ChartCard title="Company brokerage, last 14 days" subtitle="All clients" right={<span className="chart-total">{charts.revenueTrend.reduce((s, d) => s + d.brokerage, 0).toLocaleString(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })}</span>}>
              <TrendChart data={charts.revenueTrend} />
            </ChartCard>
            <ChartCard title="Client mix" subtitle="By activity status">
              <StatusDonut data={charts.clientStatus} />
            </ChartCard>
            <ChartCard title="Top symbols" subtitle="By brokerage generated">
              <BarList data={charts.topSymbols} />
            </ChartCard>
            <ChartCard title="Sync duration" subtitle={`Last ${charts.syncDurationTrend.length} runs`}>
              <DurationBars data={charts.syncDurationTrend} />
            </ChartCard>
          </div>
        </>
      )}

      <div className="dash-columns">
        <div>
          <h3>Recent Sync Jobs</h3>
          <table>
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

        <div>
          <h3>Recent Activity</h3>
          <table>
            <thead><tr><th>Date</th><th>Client</th><th>Symbol</th><th>Brokerage</th></tr></thead>
            <tbody>
              {recentActivity.trades.map((t) => (
                <tr key={t.id}><td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>₹{t.brokerage}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="admin-actions">
        <h3>Sync administration</h3>
        <div className="filters">
          <button disabled={busy} onClick={() => runAction(api.triggerSync, 'Sync started.')}>Trigger sync now</button>
          <button disabled={busy} onClick={() => runAction(api.pauseSync, 'Automatic sync paused.')}>Pause automatic sync</button>
          <button disabled={busy} onClick={() => runAction(api.resumeSync, 'Automatic sync resumed.')}>Resume automatic sync</button>
        </div>
        {actionMessage && <p className="hint">{actionMessage}</p>}
      </div>
    </div>
  );
}

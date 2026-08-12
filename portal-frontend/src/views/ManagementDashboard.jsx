import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { ChartCard, TrendChart, BarList, StatusDonut, DurationBars, StatList } from '../charts/Charts';

function StatCard({ label, value, hero }) {
  return (
    <div className={`stat-card${hero ? ' stat-hero' : ''}`}>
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

// Compact "Aug 13, 4:33 AM" form - the full toLocaleString() (with year and
// seconds) was long enough to wrap inside the narrow rail's stat-list value
// column, leaving an orphaned "AM" on its own line.
function fmtTime(iso) {
  return iso
    ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : 'never';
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
        <StatCard hero label="Today's Brokerage" value={`₹${today.brokerage.toLocaleString()}`} />
        <StatCard label="Today's Trades" value={today.trades} />
        <StatCard label="Total Clients" value={totals.clients} />
        <StatCard label="Total Employees" value={totals.employees} />
        <StatCard label="Total Trades" value={totals.trades} />
        <StatCard label="Total Incentives" value={`₹${totals.incentives.toLocaleString()}`} />
      </div>

      <div className="dash-grid">
        <div className="dash-main">
          {charts && (
            <ChartCard
              title="Company brokerage, last 14 days"
              subtitle="All clients"
              right={<span className="chart-total">{charts.revenueTrend.reduce((s, d) => s + d.brokerage, 0).toLocaleString(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })}</span>}
            >
              <TrendChart data={charts.revenueTrend} height={220} />
            </ChartCard>
          )}

          <h3>Recent activity</h3>
          <div className="dash-columns">
            <div>
              <h4 className="table-caption">Recent sync jobs</h4>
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

            <div>
              <h4 className="table-caption">Recent trades</h4>
              <table className="table-compact">
                <thead><tr><th>Date</th><th>Client</th><th>Symbol</th><th>Brokerage</th></tr></thead>
                <tbody>
                  {recentActivity.trades.map((t) => (
                    <tr key={t.id}><td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>₹{t.brokerage}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="dash-rail">
          {charts && (
            <>
              <ChartCard title="Client mix" subtitle="By activity status">
                <StatusDonut data={charts.clientStatus} />
              </ChartCard>
              <ChartCard title="Top symbols" subtitle="By brokerage generated">
                <BarList data={charts.topSymbols} />
              </ChartCard>
              <ChartCard title="Sync duration" subtitle={`Last ${charts.syncDurationTrend.length} runs`}>
                <DurationBars data={charts.syncDurationTrend} />
              </ChartCard>
            </>
          )}
        </div>
      </div>

      {/* Sync administration/health get a wide two-column row of their own
          rather than living in the narrow 296px rail - both a button stack
          and a 7-row stat list need real width to breathe, and squeezed into
          the rail they read as cramped/jumbled. */}
      <div className="sync-columns">
        <div className="rail-card">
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

        <div className="rail-card">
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

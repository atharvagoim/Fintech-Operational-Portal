import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { ChartCard, TrendChart, BarList, StatusDonut } from '../charts/Charts';

function StatCard({ label, value }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function fmtTime(iso) {
  return iso ? new Date(iso).toLocaleString() : 'never';
}

// The Relationship Manager's personal dashboard - every number on this page comes
// from /api/dashboard scoped server-side to req.user.id. There is no company-wide
// figure anywhere on this screen.
export default function EmployeeDashboard() {
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(() => { api.dashboard().then(setData).catch(() => {}); }, []);

  useEffect(load, [load]);
  useEffect(() => {
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [load]);
  useLiveSync((event) => {
    load();
    if (event.type === 'resource:updated') setNotice(`New ${event.resource} data synced at ${new Date(event.syncedAt).toLocaleTimeString()}`);
  });

  if (!data) return <p>Loading dashboard…</p>;

  return (
    <div>
      <h2>Welcome, {data.welcomeName}</h2>
      {notice && <p className="sync-notice">{notice}</p>}

      <div className="stat-grid">
        <StatCard label="Assigned Clients" value={data.assignedClients} />
        <StatCard label="Today's Trades" value={data.today.trades} />
        <StatCard label="Total Brokerage Generated" value={`₹${data.totalBrokerage.toLocaleString()}`} />
        <StatCard label="My Incentive" value={`₹${data.myIncentive.toLocaleString()}`} />
        <StatCard label="Today's Brokerage" value={`₹${data.today.brokerage.toLocaleString()}`} />
      </div>

      {data.charts && (
        <>
          <h3>Analytics</h3>
          <div className="chart-grid">
            <ChartCard title="Brokerage, last 14 days" subtitle="Your book only" right={<span className="chart-total">{data.charts.revenueTrend.reduce((s, d) => s + d.brokerage, 0).toLocaleString(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })}</span>}>
              <TrendChart data={data.charts.revenueTrend} />
            </ChartCard>
            <ChartCard title="Client mix" subtitle="By activity status">
              <StatusDonut data={data.charts.clientStatus} />
            </ChartCard>
            <ChartCard title="Top symbols" subtitle="By brokerage generated">
              <BarList data={data.charts.topSymbols} />
            </ChartCard>
          </div>
        </>
      )}

      <div className="dash-columns">
        <div>
          <h3>Recent Trades</h3>
          <table>
            <thead><tr><th>Date</th><th>Client</th><th>Symbol</th><th>Side</th><th>Brokerage</th></tr></thead>
            <tbody>
              {data.recentTrades.map((t) => (
                <tr key={t.id}>
                  <td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>{t.side}</td><td>₹{t.brokerage}</td>
                </tr>
              ))}
              {data.recentTrades.length === 0 && <tr><td colSpan={5} className="hint">No trades yet.</td></tr>}
            </tbody>
          </table>
        </div>

        <div>
          <h3>Recent Client Activity</h3>
          <table>
            <thead><tr><th>Client</th><th>Last Trade</th><th>Trades</th></tr></thead>
            <tbody>
              {data.recentClientActivity.map((c) => (
                <tr key={c.id}><td>{c.name}</td><td>{c.last_trade_date || '—'}</td><td>{c.trade_count}</td></tr>
              ))}
              {data.recentClientActivity.length === 0 && <tr><td colSpan={3} className="hint">No assigned clients yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <h3>Sync status</h3>
      <div className="stat-grid">
        <StatCard label="Current Sync Status" value={data.sync.currentSyncStatus} />
        <StatCard label="Last Successful Sync" value={fmtTime(data.sync.lastSuccessfulSync?.ended_at)} />
      </div>
    </div>
  );
}

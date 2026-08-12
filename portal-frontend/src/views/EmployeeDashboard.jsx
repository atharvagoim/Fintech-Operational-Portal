import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { ChartCard, TrendChart, BarList, StatusDonut, StatList } from '../charts/Charts';

function StatCard({ label, value, hero }) {
  return (
    <div className={`stat-card${hero ? ' stat-hero' : ''}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

// Compact "Aug 13, 4:33 AM" form - the full toLocaleString() (with year and
// seconds) was long enough to wrap inside the narrow rail's stat-list value
// column, leaving an orphaned "AM" on its own line.
function fmtTime(iso) {
  return iso
    ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : 'never';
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
        <StatCard hero label="My Incentive" value={`₹${data.myIncentive.toLocaleString()}`} />
        <StatCard label="Assigned Clients" value={data.assignedClients} />
        <StatCard label="Today's Trades" value={data.today.trades} />
        <StatCard label="Today's Brokerage" value={`₹${data.today.brokerage.toLocaleString()}`} />
        <StatCard label="Total Brokerage Generated" value={`₹${data.totalBrokerage.toLocaleString()}`} />
      </div>

      <div className="dash-grid">
        <div className="dash-main">
          {data.charts && (
            <ChartCard
              title="Brokerage, last 14 days"
              subtitle="Your book only"
              right={<span className="chart-total">{data.charts.revenueTrend.reduce((s, d) => s + d.brokerage, 0).toLocaleString(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })}</span>}
            >
              <TrendChart data={data.charts.revenueTrend} height={220} />
            </ChartCard>
          )}

          <h3>Recent activity</h3>
          <div className="dash-columns">
            <div>
              <h4 className="table-caption">Recent trades</h4>
              <table className="table-compact">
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
              <h4 className="table-caption">Recent client activity</h4>
              <table className="table-compact">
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
        </div>

        <div className="dash-rail">
          {data.charts && (
            <>
              <ChartCard title="Client mix" subtitle="By activity status">
                <StatusDonut data={data.charts.clientStatus} />
              </ChartCard>
              <ChartCard title="Top symbols" subtitle="By brokerage generated">
                <BarList data={data.charts.topSymbols} />
              </ChartCard>
            </>
          )}

          <div className="rail-card">
            <h4>Sync status</h4>
            <StatList
              items={[
                { label: 'Current status', value: data.sync.currentSyncStatus },
                { label: 'Last successful sync', value: fmtTime(data.sync.lastSuccessfulSync?.ended_at) },
              ]}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

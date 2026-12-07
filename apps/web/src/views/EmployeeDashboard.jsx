import { useState } from 'react';
import { useDashboard } from '../useDashboard';
import { useLiveSync } from '../useLiveSync';
import { ChartCard, StatusDonut, StatList } from '../charts/Charts';
import { PortfolioStrip, BrokerageCard, SymbolList } from '../DashboardParts';
import { fmtINR, fmtTime, weekChange } from '../format';

// The Relationship Manager's personal dashboard - every number on this page comes
// from /api/dashboard scoped server-side to req.user.id. There is no company-wide
// figure anywhere on this screen.
export default function EmployeeDashboard() {
  const data = useDashboard();
  const [notice, setNotice] = useState('');

  useLiveSync((event) => {
    if (event.type === 'resource:updated' && !event.initial) setNotice(`New ${event.resource} data synced at ${new Date(event.syncedAt).toLocaleTimeString()}`);
  });

  if (!data) return <p>Loading dashboard…</p>;

  const trend = data.charts?.revenueTrend ?? [];
  const tiles = [
    {
      icon: 'gift', title: 'Incentive',
      rows: [['Earned', fmtINR(data.myIncentive)], ['This week', weekChange(trend)]],
    },
    {
      icon: 'rupee', title: 'Brokerage', spark: trend.map((d) => d.brokerage),
      rows: [['Total', fmtINR(data.totalBrokerage)], ['Today', fmtINR(data.today.brokerage)]],
    },
    {
      icon: 'trades', title: 'Trades', spark: trend.map((d) => d.trades),
      rows: [['Today', data.today.trades], ['14 days', trend.reduce((s, d) => s + d.trades, 0)]],
    },
    {
      icon: 'users', title: 'Clients',
      rows: [['Assigned', data.assignedClients], ['Active', data.charts?.clientStatus.active ?? 0]],
    },
  ];

  return (
    <div className="dashboard">
      <div className="section-head"><h2>Welcome, {data.welcomeName}</h2></div>
      {notice && <p className="sync-notice">{notice}</p>}

      <PortfolioStrip tiles={tiles} />

      {data.charts && (
        <div className="dash-grid">
          <BrokerageCard title="My brokerage" subtitle="Your book only" data={trend} />
          <SymbolList symbols={data.charts.topSymbols} />
        </div>
      )}

      <div className="dash-columns">
        <div className="card">
          <h4>Recent trades</h4>
          <table className="table-compact">
            <thead><tr><th>Date</th><th>Client</th><th>Symbol</th><th>Side</th><th>Brokerage</th></tr></thead>
            <tbody>
              {data.recentTrades.map((t) => (
                <tr key={t.id}>
                  <td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>{t.side}</td><td>{fmtINR(t.brokerage, 2)}</td>
                </tr>
              ))}
              {data.recentTrades.length === 0 && <tr><td colSpan={5} className="hint">No trades yet.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h4>Recent client activity</h4>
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

      <div className="dash-columns">
        {data.charts && (
          <ChartCard title="Client mix" subtitle="By activity status">
            <StatusDonut data={data.charts.clientStatus} />
          </ChartCard>
        )}
        <div className="card">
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
  );
}

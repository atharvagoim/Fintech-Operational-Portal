import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';

function StatCard({ label, value }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

// Only ever the logged-in RM's own numbers - GET /api/my-incentives is scoped by
// the JWT server-side, with no employeeId parameter accepted anywhere.
export default function MyIncentives() {
  const [data, setData] = useState(null);

  const load = useCallback(() => { api.myIncentives().then(setData).catch(() => {}); }, []);
  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'resource:updated' && event.resource === 'trades') load(); });

  if (!data) return <p>Loading…</p>;

  const { current, today, monthly, recentChange } = data;

  return (
    <div>
      <h2>My Incentives</h2>

      <div className="stat-grid">
        <StatCard label="Current Incentive" value={`₹${(current?.incentive ?? 0).toFixed(2)}`} />
        <StatCard label="Monthly Incentive (this month)" value={`₹${(monthly[0]?.incentive ?? 0).toFixed(2)}`} />
        <StatCard label="Today's Brokerage" value={`₹${today.brokerage.toFixed(2)}`} />
        <StatCard label="Number of Clients" value={current?.client_count ?? 0} />
        <StatCard label="Number of Trades" value={current?.trade_count ?? 0} />
      </div>

      {recentChange !== null && (
        <p className="hint">
          Change vs. previous month: {recentChange >= 0 ? '+' : ''}₹{recentChange.toFixed(2)}
        </p>
      )}

      <h3>Historical Incentives (by month)</h3>
      <table>
        <thead><tr><th>Month</th><th>Trades</th><th>Brokerage</th><th>Incentive</th></tr></thead>
        <tbody>
          {monthly.map((m) => (
            <tr key={m.month}>
              <td>{m.month}</td><td>{m.trade_count}</td><td>₹{m.brokerage.toFixed(2)}</td><td>₹{m.incentive.toFixed(2)}</td>
            </tr>
          ))}
          {monthly.length === 0 && <tr><td colSpan={4} className="hint">No trade history yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

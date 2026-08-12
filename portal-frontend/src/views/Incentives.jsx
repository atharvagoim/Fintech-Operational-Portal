import { useEffect, useState, useCallback, useMemo } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { useAuth } from '../AuthContext';

// Employees see only their own incentive; management sees everyone's - both
// scoped server-side from the JWT's role/id, never from a client-picked employee.
export default function Incentives() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [scope, setScope] = useState('own');
  const [q, setQ] = useState('');
  const [sortKey, setSortKey] = useState('total_brokerage');
  const [sortDir, setSortDir] = useState('desc');

  const load = useCallback(() => {
    api.incentives({ q }).then((r) => { setRows(r.data.filter(Boolean)); setScope(r.scope); });
  }, [q]);

  useEffect(load, [load]);
  useLiveSync((event) => {
    if (event.type === 'resource:updated' && (event.resource === 'trades' || event.resource === 'mappings')) load();
  });

  const sorted = useMemo(() => {
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'string') return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      return sortDir === 'asc' ? av - bv : bv - av;
    });
    return copy;
  }, [rows, sortKey, sortDir]);

  function sortBy(key) {
    if (sortKey === key) setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('desc'); }
  }

  function arrow(key) {
    if (sortKey !== key) return '';
    return sortDir === 'asc' ? ' ▲' : ' ▼';
  }

  return (
    <div>
      <h2>Incentives — {scope === 'all' ? 'All Employees (Management view)' : user?.name}</h2>
      {scope === 'all' && (
        <div className="filters">
          <input placeholder="Search employee name or ID…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th className="sortable" onClick={() => sortBy('name')}>Employee{arrow('name')}</th>
            <th>Role</th>
            <th className="sortable" onClick={() => sortBy('client_count')}>Mapped Clients{arrow('client_count')}</th>
            <th className="sortable" onClick={() => sortBy('trade_count')}>Trades{arrow('trade_count')}</th>
            <th>Rate</th>
            <th className="sortable" onClick={() => sortBy('total_brokerage')}>Total Brokerage{arrow('total_brokerage')}</th>
            <th className="sortable" onClick={() => sortBy('incentive')}>Incentive{arrow('incentive')}</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.employee_id}>
              <td>{r.name}</td><td>{r.role}</td><td>{r.client_count}</td><td>{r.trade_count}</td>
              <td>{(r.incentive_rate * 100).toFixed(1)}%</td>
              <td>₹{r.total_brokerage.toFixed(2)}</td>
              <td>₹{r.incentive.toFixed(2)}</td>
            </tr>
          ))}
          {sorted.length === 0 && <tr><td colSpan={7} className="hint">No incentive records found.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

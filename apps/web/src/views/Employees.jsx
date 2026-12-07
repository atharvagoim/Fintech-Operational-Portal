import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import Pagination from '../Pagination';

export default function Employees() {
  const [employees, setEmployees] = useState([]);
  const [meta, setMeta] = useState({ totalRecords: 0, totalPages: 1, currentPage: 1 });
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [loadedAt, setLoadedAt] = useState(null);

  const load = useCallback(() => {
    api.employees({ page, limit: 25, q }).then((r) => {
      setEmployees(r.data);
      setMeta(r);
      setLoadedAt(new Date());
    });
  }, [page, q]);

  useEffect(load, [load]);
  useLiveSync((event) => {
    if (event.type === 'resource:updated' && (event.resource === 'employees' || event.resource === 'trades' || event.resource === 'mappings')) load();
  });

  return (
    <div>
      <h2>Employees {loadedAt && <span className="asof"> — updated {loadedAt.toLocaleTimeString()}</span>}</h2>
      <div className="filters">
        <input
          placeholder="Search name, employee ID, or email…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }}
        />
      </div>
      <table>
        <thead>
          <tr>
            <th>ID</th><th>Name</th><th>Role</th><th>Assigned Clients</th>
            <th>Total Brokerage</th><th>Total Incentive</th><th>Today's Trades</th>
            <th>Today's Brokerage</th><th>Recent Activity</th>
          </tr>
        </thead>
        <tbody>
          {employees.map((e) => (
            <tr key={e.id}>
              <td>{e.id}</td>
              <td>{e.name}</td>
              <td><span className={`role-pill role-${e.role}`}>{e.role === 'management' ? 'Management' : 'RM'}</span></td>
              <td>{e.assigned_clients}</td>
              <td>₹{e.total_brokerage.toFixed(2)}</td>
              <td>₹{e.total_incentive.toFixed(2)}</td>
              <td>{e.today_trade_count}</td>
              <td>₹{e.today_brokerage.toFixed(2)}</td>
              <td>{e.last_activity || '—'}</td>
            </tr>
          ))}
          {employees.length === 0 && <tr><td colSpan={9} className="hint">No employees found.</td></tr>}
        </tbody>
      </table>
      <Pagination currentPage={meta.currentPage} totalPages={meta.totalPages} totalRecords={meta.totalRecords} onPageChange={setPage} />
    </div>
  );
}

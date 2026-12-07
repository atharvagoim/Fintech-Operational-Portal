import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import Pagination from '../Pagination';

export default function Clients({ initialQ = '' }) {
  const [clients, setClients] = useState([]);
  const [meta, setMeta] = useState({ totalRecords: 0, totalPages: 1, currentPage: 1 });
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(initialQ);
  const [employeeId, setEmployeeId] = useState('');
  const [loadedAt, setLoadedAt] = useState(null);

  const load = useCallback(() => {
    api.clients({ page, limit: 25, q, employeeId }).then((r) => {
      setClients(r.data);
      setMeta(r);
      setLoadedAt(new Date());
    });
  }, [page, q, employeeId]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'resource:updated' && (event.resource === 'clients' || event.resource === 'trades')) load(); });

  function updateFilter(setter) {
    return (e) => { setter(e.target.value); setPage(1); };
  }

  return (
    <div>
      <h2>Clients {loadedAt && <span className="asof"> — updated {loadedAt.toLocaleTimeString()}</span>}</h2>
      <div className="filters">
        <input placeholder="Search name, client ID, or PAN…" value={q} onChange={updateFilter(setQ)} />
        <input placeholder="Filter by RM employee ID…" value={employeeId} onChange={updateFilter(setEmployeeId)} />
      </div>
      <table>
        <thead>
          <tr>
            <th>ID</th><th>Name</th><th>Segment</th><th>City</th>
            <th>Relationship Manager</th><th>Status</th><th>Trades</th><th>Brokerage</th><th>Last Activity</th>
          </tr>
        </thead>
        <tbody>
          {clients.map((c) => (
            <tr key={c.id}>
              <td>{c.id}</td><td>{c.name}</td><td>{c.segment}</td><td>{c.city}</td>
              <td>{c.assigned_employee_name || <span className="hint">unassigned</span>}</td>
              <td><span className={`status-pill status-${c.status}`}>{c.status}</span></td>
              <td>{c.trade_count}</td>
              <td>₹{c.brokerage.toFixed(2)}</td>
              <td>{c.last_activity || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination currentPage={meta.currentPage} totalPages={meta.totalPages} totalRecords={meta.totalRecords} onPageChange={setPage} />
    </div>
  );
}

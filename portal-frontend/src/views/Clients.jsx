import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import Pagination from '../Pagination';

export default function Clients() {
  const [clients, setClients] = useState([]);
  const [meta, setMeta] = useState({ totalRecords: 0, totalPages: 1, currentPage: 1 });
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [loadedAt, setLoadedAt] = useState(null);

  const load = useCallback(() => {
    api.clients({ page, limit: 25, q }).then((r) => {
      setClients(r.data);
      setMeta(r);
      setLoadedAt(new Date());
    });
  }, [page, q]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'resource:updated' && event.resource === 'clients') load(); });

  return (
    <div>
      <h2>Clients {loadedAt && <span className="asof"> — updated {loadedAt.toLocaleTimeString()}</span>}</h2>
      <div className="filters">
        <input
          placeholder="Search name, client ID, or PAN…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }}
        />
      </div>
      <table>
        <thead><tr><th>ID</th><th>Name</th><th>Segment</th><th>City</th><th>PAN</th><th>Onboarded</th></tr></thead>
        <tbody>
          {clients.map((c) => (
            <tr key={c.id}>
              <td>{c.id}</td><td>{c.name}</td><td>{c.segment}</td><td>{c.city}</td><td>{c.pan}</td><td>{c.created_at}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination currentPage={meta.currentPage} totalPages={meta.totalPages} totalRecords={meta.totalRecords} onPageChange={setPage} />
    </div>
  );
}

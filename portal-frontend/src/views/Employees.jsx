import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import Pagination from '../Pagination';

export default function Employees() {
  const [employees, setEmployees] = useState([]);
  const [meta, setMeta] = useState({ totalRecords: 0, totalPages: 1, currentPage: 1 });
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');

  const load = useCallback(() => {
    api.employees({ page, limit: 25, q }).then((r) => { setEmployees(r.data); setMeta(r); });
  }, [page, q]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'resource:updated' && event.resource === 'employees') load(); });

  return (
    <div>
      <h2>Employees</h2>
      <div className="filters">
        <input
          placeholder="Search name, employee ID, or email…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }}
        />
      </div>
      <table>
        <thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Role</th></tr></thead>
        <tbody>
          {employees.map((e) => (
            <tr key={e.id}><td>{e.id}</td><td>{e.name}</td><td>{e.email}</td><td>{e.role}</td></tr>
          ))}
        </tbody>
      </table>
      <Pagination currentPage={meta.currentPage} totalPages={meta.totalPages} totalRecords={meta.totalRecords} onPageChange={setPage} />
    </div>
  );
}

import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';

export default function Employees() {
  const [employees, setEmployees] = useState([]);

  const load = useCallback(() => { api.employees().then((r) => setEmployees(r.data)); }, []);
  useEffect(load, [load]);
  useLiveSync((event) => { if (event.resource === 'employees') load(); });

  return (
    <div>
      <h2>Employees ({employees.length})</h2>
      <table>
        <thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Role</th></tr></thead>
        <tbody>
          {employees.map((e) => (
            <tr key={e.id}><td>{e.id}</td><td>{e.name}</td><td>{e.email}</td><td>{e.role}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

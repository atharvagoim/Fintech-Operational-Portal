import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';

export default function MyClients({ currentEmployee }) {
  const [clients, setClients] = useState([]);

  const load = useCallback(() => {
    if (!currentEmployee) return;
    api.myClients(currentEmployee.id).then((r) => setClients(r.data));
  }, [currentEmployee]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.resource === 'clients' || event.resource === 'mappings') load(); });

  if (!currentEmployee) return <p>Select an employee to view their clients.</p>;

  return (
    <div>
      <h2>My Clients — {currentEmployee.name} ({clients.length})</h2>
      <table>
        <thead><tr><th>ID</th><th>Name</th><th>Segment</th><th>City</th></tr></thead>
        <tbody>
          {clients.map((c) => (
            <tr key={c.id}><td>{c.id}</td><td>{c.name}</td><td>{c.segment}</td><td>{c.city}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { useAuth } from '../AuthContext';

// Scoped to the logged-in employee - the server derives "which clients" from the
// JWT (req.user.id), not from anything this component sends.
export default function MyClients() {
  const { user } = useAuth();
  const [clients, setClients] = useState([]);

  const load = useCallback(() => {
    api.myClients().then((r) => setClients(r.data));
  }, []);

  useEffect(load, [load]);
  useLiveSync((event) => {
    if (event.type === 'resource:updated' && (event.resource === 'clients' || event.resource === 'mappings')) load();
  });

  return (
    <div>
      <h2>My Clients — {user?.name} ({clients.length})</h2>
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

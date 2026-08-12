import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';

export default function Clients() {
  const [clients, setClients] = useState([]);
  const [loadedAt, setLoadedAt] = useState(null);

  const load = useCallback(() => {
    api.clients().then((r) => {
      setClients(r.data);
      setLoadedAt(new Date());
    });
  }, []);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.resource === 'clients') load(); });

  return (
    <div>
      <h2>Clients ({clients.length}){loadedAt && <span className="asof"> — updated {loadedAt.toLocaleTimeString()}</span>}</h2>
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
    </div>
  );
}

import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { useAuth } from '../AuthContext';

// Scoped to the logged-in employee - the server derives "which clients" from the
// JWT (req.user.id), not from anything this component sends. An RM can never see
// another RM's book, even by editing the request.
export default function MyClients() {
  const { user } = useAuth();
  const [clients, setClients] = useState([]);

  const load = useCallback(() => {
    api.myClients().then((r) => setClients(r.data));
  }, []);

  useEffect(load, [load]);
  useLiveSync((event) => {
    if (event.type === 'resource:updated' && (event.resource === 'clients' || event.resource === 'trades' || event.resource === 'mappings')) load();
  });

  return (
    <div>
      <h2>My Clients — {user?.name} ({clients.length})</h2>
      <table>
        <thead><tr><th>Client ID</th><th>Name</th><th>Status</th><th>Brokerage</th><th>Last Trade Date</th><th>Recent Activity</th></tr></thead>
        <tbody>
          {clients.map((c) => (
            <tr key={c.id}>
              <td>{c.id}</td>
              <td>{c.name}</td>
              <td><span className={`status-pill status-${c.status}`}>{c.status}</span></td>
              <td>₹{c.brokerage.toFixed(2)}</td>
              <td>{c.last_trade_date || '—'}</td>
              <td>{c.trade_count} trade{c.trade_count === 1 ? '' : 's'}</td>
            </tr>
          ))}
          {clients.length === 0 && <tr><td colSpan={6} className="hint">No clients assigned yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

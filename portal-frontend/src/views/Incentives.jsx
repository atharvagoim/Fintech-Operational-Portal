import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { useAuth } from '../AuthContext';

// Employees see only their own incentive; management sees everyone's - both
// scoped server-side from the JWT's role/id, never from a client-picked employee.
export default function Incentives() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [scope, setScope] = useState('own');

  const load = useCallback(() => {
    api.incentives().then((r) => { setRows(r.data.filter(Boolean)); setScope(r.scope); });
  }, []);

  useEffect(load, [load]);
  useLiveSync((event) => {
    if (event.type === 'resource:updated' && (event.resource === 'trades' || event.resource === 'mappings')) load();
  });

  return (
    <div>
      <h2>Incentives — {scope === 'all' ? 'All Employees (Management view)' : user?.name}</h2>
      <table>
        <thead><tr><th>Employee</th><th>Role</th><th>Mapped Clients</th><th>Rate</th><th>Total Brokerage</th><th>Incentive</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.employee_id}>
              <td>{r.name}</td><td>{r.role}</td><td>{r.client_count}</td>
              <td>{(r.incentive_rate * 100).toFixed(1)}%</td>
              <td>₹{r.total_brokerage.toFixed(2)}</td>
              <td>₹{r.incentive.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

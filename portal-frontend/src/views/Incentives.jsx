import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';

export default function Incentives({ currentEmployee }) {
  const [rows, setRows] = useState([]);
  const [scope, setScope] = useState('own');

  const load = useCallback(() => {
    if (!currentEmployee) return;
    api.incentives(currentEmployee.id).then((r) => { setRows(r.data); setScope(r.scope); });
  }, [currentEmployee]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.resource === 'trades' || event.resource === 'mappings') load(); });

  if (!currentEmployee) return <p>Select an employee to view incentives.</p>;

  return (
    <div>
      <h2>Incentives — {scope === 'all' ? 'All Employees (Management view)' : currentEmployee.name}</h2>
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

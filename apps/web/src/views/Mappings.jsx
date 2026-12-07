import { Fragment, useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';

function StatCard({ label, value }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

export default function Mappings() {
  const [data, setData] = useState(null);
  const [expanded, setExpanded] = useState(null);

  const load = useCallback(() => { api.mappings().then(setData).catch(() => {}); }, []);
  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'resource:updated' && (event.resource === 'mappings' || event.resource === 'clients')) load(); });

  if (!data) return <p>Loading…</p>;

  return (
    <div>
      <h2>Employee ↔ Client Mapping</h2>
      <div className="stat-grid">
        <StatCard label="Relationship Managers" value={data.stats.totalEmployees} />
        <StatCard label="Total Mappings" value={data.stats.totalMappings} />
        <StatCard label="Avg Clients / RM" value={data.stats.avgClientsPerEmployee} />
        <StatCard label="Unmapped Clients" value={data.stats.unmappedClients} />
      </div>

      <table>
        <thead><tr><th></th><th>Employee</th><th>Assigned Clients</th></tr></thead>
        <tbody>
          {data.data.map((row) => (
            <Fragment key={row.employeeId}>
              <tr className="mapping-row" onClick={() => setExpanded(expanded === row.employeeId ? null : row.employeeId)}>
                <td>{expanded === row.employeeId ? '▾' : '▸'}</td>
                <td>{row.employeeName} <span className="hint">({row.employeeId})</span></td>
                <td>{row.clientCount}</td>
              </tr>
              {expanded === row.employeeId && (
                <tr key={`${row.employeeId}-detail`}>
                  <td></td>
                  <td colSpan={2}>
                    <table className="nested-table">
                      <thead><tr><th>Client ID</th><th>Name</th><th>Segment</th><th>City</th></tr></thead>
                      <tbody>
                        {row.clients.map((c) => (
                          <tr key={c.id}><td>{c.id}</td><td>{c.name}</td><td>{c.segment}</td><td>{c.city}</td></tr>
                        ))}
                        {row.clients.length === 0 && <tr><td colSpan={4} className="hint">No clients assigned.</td></tr>}
                      </tbody>
                    </table>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

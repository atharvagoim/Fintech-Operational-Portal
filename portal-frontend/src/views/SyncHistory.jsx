import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import Pagination from '../Pagination';

function fmtMs(ms) {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export default function SyncHistory() {
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState({ totalRecords: 0, totalPages: 1, currentPage: 1 });
  const [page, setPage] = useState(1);
  const [resource, setResource] = useState('');

  const load = useCallback(() => {
    api.syncHistory({ page, limit: 20, resource }).then((r) => { setRows(r.data); setMeta(r); });
  }, [page, resource]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'sync:status' || event.type === 'resource:updated') load(); });

  return (
    <div>
      <h2>Sync History</h2>
      <div className="filters">
        <label>
          Resource{' '}
          <select value={resource} onChange={(e) => { setResource(e.target.value); setPage(1); }}>
            <option value="">All</option>
            <option value="clients">Clients</option>
            <option value="trades">Trades</option>
            <option value="employees">Employees</option>
            <option value="mappings">Mappings</option>
          </select>
        </label>
      </div>
      <table>
        <thead>
          <tr>
            <th>Started</th><th>Resource</th><th>Trigger</th><th>Status</th><th>Duration</th>
            <th>Retries</th><th>Processed</th><th>Inserted</th><th>Updated</th><th>Failed</th><th>Failure reason</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.status === 'failed' ? 'row-failed' : ''}>
              <td>{new Date(r.started_at).toLocaleString()}</td>
              <td>{r.resource}</td>
              <td>{r.trigger}</td>
              <td>{r.status}</td>
              <td>{fmtMs(r.duration_ms)}</td>
              <td>{r.retry_count}</td>
              <td>{r.records_processed}</td>
              <td>{r.records_inserted}</td>
              <td>{r.records_updated}</td>
              <td>{r.records_failed}</td>
              <td className="failure-reason">{r.failure_reason || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination currentPage={meta.currentPage} totalPages={meta.totalPages} totalRecords={meta.totalRecords} onPageChange={setPage} />
    </div>
  );
}

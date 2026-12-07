import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { fmtMs } from '../format';

function StatusRow({ label, ok, detail }) {
  return (
    <div className="status-row">
      <span className={`status-dot ${ok ? 'ok' : 'down'}`} />
      <span className="status-label">{label}</span>
      <span className="status-detail">{detail}</span>
    </div>
  );
}

export default function SystemStatus() {
  const [data, setData] = useState(null);

  const load = useCallback(() => { api.system().then(setData).catch(() => {}); }, []);
  useEffect(load, [load]);
  useLiveSync(() => load());

  if (!data) return <p>Loading…</p>;

  return (
    <div>
      <h2>System Status</h2>
      <p className={`health-banner health-${data.overallStatus === 'healthy' ? 'healthy' : 'degraded'}`}>
        Overall: {data.overallStatus === 'healthy' ? 'Healthy' : 'Degraded'}
      </p>

      <div className="status-panel">
        <StatusRow label="Database" ok={data.database.reachable} detail={`${data.database.latencyMs} ms`} />
        <StatusRow label="Mock BSE API" ok={data.mockBse.reachable} detail={data.mockBse.reachable ? `${data.mockBse.latencyMs} ms` : data.mockBse.error} />
        <StatusRow label="Automatic Sync" ok={data.syncLoop.running} detail={data.syncLoop.running ? (data.syncLoop.lockHeldBy ? `${data.syncLoop.lockHeldBy} cycle in progress` : 'on: refreshes when the data is stale') : 'paused'} />
      </div>

      <h3>Current sync state</h3>
      <table>
        <thead><tr><th>Resource</th><th>Status</th><th>Last Success</th><th>Retries</th></tr></thead>
        <tbody>
          {Object.entries(data.syncLoop.resources).map(([resource, s]) => (
            <tr key={resource}>
              <td>{resource}</td>
              <td>{s.status}</td>
              <td>{s.last_success_at ? new Date(s.last_success_at).toLocaleString() : 'never'}</td>
              <td>{s.consecutive_failures}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Retry configuration</h3>
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-value">{data.retryConfig.maxRetries}</div>
          <div className="stat-label">Max Retries per Pull</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{fmtMs(data.retryConfig.pullDelayHintMs)}</div>
          <div className="stat-label">Configured Pull Delay</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{data.lastSuccessfulSync ? new Date(data.lastSuccessfulSync.ended_at).toLocaleString() : 'never'}</div>
          <div className="stat-label">Last Successful Sync</div>
        </div>
      </div>
    </div>
  );
}

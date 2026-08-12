import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import { useAuth } from '../AuthContext';

function StatCard({ label, value }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function fmtMs(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function fmtTime(iso) {
  return iso ? new Date(iso).toLocaleString() : 'never';
}

export default function Dashboard() {
  const { user } = useAuth();
  const isManagement = user?.role === 'management';
  const [data, setData] = useState(null);
  const [actionMessage, setActionMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api.dashboard().then(setData).catch(() => {}); }, []);

  useEffect(load, [load]);
  useEffect(() => {
    // Fallback refresh in case a WS event is missed - the dashboard is a summary
    // view, not something that needs true real-time precision.
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [load]);
  // Auto-refresh immediately whenever any resource sync completes or its status changes.
  useLiveSync(() => load());

  async function runAction(fn, successMsg) {
    setBusy(true);
    setActionMessage('');
    try {
      const res = await fn();
      setActionMessage(res?.message || successMsg);
    } catch (err) {
      setActionMessage(err.message);
    } finally {
      setBusy(false);
      load();
    }
  }

  if (!data) return <p>Loading dashboard…</p>;

  const { totals, sync } = data;

  return (
    <div>
      <h2>Dashboard</h2>

      <div className="stat-grid">
        <StatCard label="Total Clients" value={totals.clients} />
        <StatCard label="Total Trades" value={totals.trades} />
        <StatCard label="Employees" value={totals.employees} />
        <StatCard label="Total Brokerage" value={`₹${totals.brokerage.toLocaleString()}`} />
        <StatCard label="Total Incentives" value={`₹${totals.incentives.toLocaleString()}`} />
      </div>

      <h3>Sync health</h3>
      <div className="stat-grid">
        <StatCard label="Current Sync Status" value={sync.currentSyncStatus} />
        <StatCard label="Last Successful Sync" value={fmtTime(sync.lastSuccessfulSync?.ended_at)} />
        <StatCard label="Retry Count (last run)" value={sync.retryCount} />
        <StatCard label="Last Sync Duration" value={fmtMs(sync.lastSyncDurationMs)} />
        <StatCard label="Avg Sync Duration" value={fmtMs(sync.avgSyncDurationMs)} />
        <StatCard label="Rows Imported" value={sync.rowsImported} />
        <StatCard label="Rows Updated" value={sync.rowsUpdated} />
        <StatCard label="Rows Failed" value={sync.rowsFailed} />
        <StatCard label="Total Retries" value={sync.totalRetries} />
        <StatCard label="Sync Runs (success / failed)" value={`${sync.successRuns} / ${sync.failedRuns}`} />
      </div>

      {isManagement && (
        <div className="admin-actions">
          <h3>Sync administration</h3>
          <div className="filters">
            <button disabled={busy} onClick={() => runAction(api.triggerSync, 'Sync started.')}>Trigger sync now</button>
            <button disabled={busy} onClick={() => runAction(api.pauseSync, 'Automatic sync paused.')}>Pause automatic sync</button>
            <button disabled={busy} onClick={() => runAction(api.resumeSync, 'Automatic sync resumed.')}>Resume automatic sync</button>
          </div>
          {actionMessage && <p className="hint">{actionMessage}</p>}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { api } from './api';
import { useAuth } from './AuthContext';
import { useLiveSync } from './useLiveSync';
import Login from './Login';
import Dashboard from './views/Dashboard';
import Clients from './views/Clients';
import Trades from './views/Trades';
import MyClients from './views/MyClients';
import Employees from './views/Employees';
import Incentives from './views/Incentives';
import SyncHistory from './views/SyncHistory';
import './App.css';

const TABS = ['Dashboard', 'Clients', 'Trades', 'My Clients', 'Employees', 'Incentives', 'Sync History'];

export default function App() {
  const { user, logout } = useAuth();

  if (!user) return <Login />;

  return <AuthenticatedApp user={user} logout={logout} />;
}

function AuthenticatedApp({ user, logout }) {
  const [tab, setTab] = useState('Dashboard');
  const [syncStatus, setSyncStatus] = useState(null);

  useEffect(() => {
    const poll = () => api.syncStatus().then(setSyncStatus).catch(() => {});
    poll();
    // Fallback poll only - real-time updates arrive over the WebSocket below.
    const id = setInterval(poll, 5000);
    return () => clearInterval(id);
  }, []);

  // Sync status badges update immediately on 'sync:status' pushes, not just the poll.
  useLiveSync((event) => { if (event.type === 'sync:status') api.syncStatus().then(setSyncStatus).catch(() => {}); });

  const visibleTabs = TABS.filter((t) => t !== 'Sync History' || user.role === 'management');

  return (
    <div className="app">
      <header>
        <h1>Arham Fintech — Internal Operations Portal</h1>
        <div className="user-info">
          <span>{user.name} <span className="role-pill">{user.role}</span></span>
          <button className="logout-btn" onClick={logout}>Log out</button>
        </div>
      </header>

      {syncStatus && (
        <div className="sync-banner">
          <SyncBadge label="Clients" state={syncStatus.clients} />
          <SyncBadge label="Trades" state={syncStatus.trades} />
          <SyncBadge label="Employees" state={syncStatus.employees} />
          <SyncBadge label="Mappings" state={syncStatus.mappings} />
        </div>
      )}

      <nav>
        {visibleTabs.map((t) => (
          <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>

      <main>
        {tab === 'Dashboard' && <Dashboard />}
        {tab === 'Clients' && <Clients />}
        {tab === 'Trades' && <Trades />}
        {tab === 'My Clients' && <MyClients />}
        {tab === 'Employees' && <Employees />}
        {tab === 'Incentives' && <Incentives />}
        {tab === 'Sync History' && user.role === 'management' && <SyncHistory />}
      </main>
    </div>
  );
}

const STATUS_CLASS = {
  idle: 'ok',
  completed: 'ok',
  running: 'busy',
  retrying: 'warn',
  failed: 'danger',
};

function SyncBadge({ label, state }) {
  if (!state) return null;
  const cls = STATUS_CLASS[state.status] || 'busy';
  const asOf = state.last_success_at ? new Date(state.last_success_at).toLocaleTimeString() : 'never';
  return (
    <span className={`badge ${cls}`}>
      {label}: {state.status} · as of {asOf}
      {state.consecutive_failures > 0 && ` · ${state.consecutive_failures} retr${state.consecutive_failures === 1 ? 'y' : 'ies'}`}
    </span>
  );
}

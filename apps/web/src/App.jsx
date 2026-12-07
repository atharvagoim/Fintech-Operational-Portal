import { useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import { useSyncStatus, refreshSyncIfOld } from './useLiveSync';
import Login from './Login';
import Sidebar, { tabsForRole } from './Sidebar';
import TopBar from './TopBar';
import EmployeeDashboard from './views/EmployeeDashboard';
import ManagementDashboard from './views/ManagementDashboard';
import Clients from './views/Clients';
import Trades from './views/Trades';
import MyClients from './views/MyClients';
import MyTrades from './views/MyTrades';
import MyIncentives from './views/MyIncentives';
import Employees from './views/Employees';
import Incentives from './views/Incentives';
import Mappings from './views/Mappings';
import SyncHistory from './views/SyncHistory';
import SystemStatus from './views/SystemStatus';
import Market from './views/Market';
import Profile from './views/Profile';
import './App.css';

export default function App() {
  const { user, logout } = useAuth();

  if (!user) return <Login />;

  return <AuthenticatedApp user={user} logout={logout} />;
}

function AuthenticatedApp({ user, logout }) {
  // Login redirection: land on Dashboard, which itself renders a completely
  // different component per role (see below) - there is no shared "Dashboard"
  // data between an employee and management, only a shared tab label.
  const [tab, setTab] = useState('Dashboard');
  const syncStatus = useSyncStatus();
  const [search, setSearch] = useState({ q: '', id: 0 });

  const selectTab = (next) => {
    setSearch((s) => ({ q: '', id: s.id }));
    setTab(next);
    refreshSyncIfOld();
  };
  // The header search opens the list that can filter on it, for this role.
  const runSearch = (q) => {
    setSearch((s) => ({ q, id: s.id + 1 }));
    setTab(user.role === 'management' ? 'Clients' : 'My Trades');
  };

  // If the role ever changes out from under a mounted session (shouldn't happen
  // outside dev/testing), make sure we never leave the user parked on a tab their
  // new role can't see.
  useEffect(() => {
    const allowed = tabsForRole(user.role);
    if (!allowed.includes(tab)) setTab('Dashboard');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.role]);

  const isManagement = user.role === 'management';

  return (
    <div className="app-shell">
      <Sidebar role={user.role} tab={tab} onSelect={selectTab} onLogout={logout} />

      <div className="app-main">
        <TopBar user={user} onSearch={runSearch} />

        <div className="app-content">
          {syncStatus && (
            <div className="sync-banner">
              <SyncBadge label="Clients" state={syncStatus.clients} />
              <SyncBadge label="Trades" state={syncStatus.trades} />
              <SyncBadge label="Employees" state={syncStatus.employees} />
              <SyncBadge label="Mappings" state={syncStatus.mappings} />
            </div>
          )}

          <main className={tab === 'Dashboard' || tab === 'Market' ? '' : 'card page-card'}>
          {tab === 'Dashboard' && (isManagement ? <ManagementDashboard /> : <EmployeeDashboard />)}

          {/* Employee-only tabs - unreachable for management since they never appear
              in the management sidebar, and the backend would 403 a management
              token calling /api/my-* anyway if it somehow got clicked. */}
          {!isManagement && tab === 'My Clients' && <MyClients />}
          {!isManagement && tab === 'My Trades' && <MyTrades key={search.id} initialQ={search.q} />}
          {!isManagement && tab === 'My Incentives' && <MyIncentives />}

          {/* Management-only tabs - unreachable for employees for the same reason,
              and every one of these API calls is requireRole('management') server-side. */}
          {isManagement && tab === 'Clients' && <Clients key={search.id} initialQ={search.q} />}
          {isManagement && tab === 'Trades' && <Trades />}
          {isManagement && tab === 'Employees' && <Employees />}
          {isManagement && tab === 'Mappings' && <Mappings />}
          {isManagement && tab === 'Incentives' && <Incentives />}
          {isManagement && tab === 'Sync History' && <SyncHistory />}
          {isManagement && tab === 'System Status' && <SystemStatus />}

          {tab === 'Market' && <Market />}
          {tab === 'Profile' && <Profile />}
          </main>
        </div>
      </div>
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

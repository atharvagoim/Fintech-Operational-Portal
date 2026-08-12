import { useEffect, useState } from 'react';
import { api } from './api';
import Clients from './views/Clients';
import Trades from './views/Trades';
import MyClients from './views/MyClients';
import Employees from './views/Employees';
import Incentives from './views/Incentives';
import './App.css';

const TABS = ['Clients', 'Trades', 'My Clients', 'Employees', 'Incentives'];

export default function App() {
  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useState('');
  const [tab, setTab] = useState('Clients');
  const [syncStatus, setSyncStatus] = useState(null);

  useEffect(() => { api.employees().then((r) => setEmployees(r.data)); }, []);

  useEffect(() => {
    const poll = () => api.syncStatus().then(setSyncStatus).catch(() => {});
    poll();
    // This is a UI status refresh only (how fresh is our data), not a data-fetch
    // poll - actual data updates arrive over the WebSocket, not this timer.
    const id = setInterval(poll, 5000);
    return () => clearInterval(id);
  }, []);

  const currentEmployee = employees.find((e) => e.id === employeeId) || null;

  return (
    <div className="app">
      <header>
        <h1>Arham Fintech — Internal Operations Portal</h1>
        <div className="employee-picker">
          <label>
            Viewing as:{' '}
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">— select employee —</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.name} ({e.role})</option>
              ))}
            </select>
          </label>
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
        {TABS.map((t) => (
          <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>

      <main>
        {tab === 'Clients' && <Clients />}
        {tab === 'Trades' && <Trades />}
        {tab === 'My Clients' && <MyClients currentEmployee={currentEmployee} />}
        {tab === 'Employees' && <Employees />}
        {tab === 'Incentives' && <Incentives currentEmployee={currentEmployee} />}
      </main>
    </div>
  );
}

function SyncBadge({ label, state }) {
  if (!state) return null;
  const cls = state.status === 'idle' ? 'ok' : state.status === 'retrying' ? 'warn' : 'busy';
  const asOf = state.last_success_at ? new Date(state.last_success_at).toLocaleTimeString() : 'never';
  return (
    <span className={`badge ${cls}`}>
      {label}: {state.status} · as of {asOf}
      {state.consecutive_failures > 0 && ` · ${state.consecutive_failures} retr${state.consecutive_failures === 1 ? 'y' : 'ies'}`}
    </span>
  );
}

// Renders a different nav list per role, so an employee is never shown a link
// they would get a 403 from. The real enforcement is on the backend (every
// management route is requireRole('management')).
import { useState } from 'react';
import { useDashboard } from './useDashboard';
import Icon from './Icons';
import Wordmark from './Wordmark';
import { Change } from './DashboardParts';
import { fmtINR, weekChange } from './format';

const EMPLOYEE_TABS = ['Dashboard', 'Market', 'My Clients', 'My Trades', 'My Incentives'];
const MANAGEMENT_TABS = ['Dashboard', 'Market', 'Clients', 'Trades', 'Employees', 'Mappings', 'Incentives', 'Sync History', 'System Status'];

const ICONS = {
  Dashboard: 'home',
  Market: 'chart',
  Clients: 'users',
  'My Clients': 'users',
  Trades: 'trades',
  'My Trades': 'trades',
  Employees: 'briefcase',
  Mappings: 'link',
  Incentives: 'gift',
  'My Incentives': 'gift',
  'Sync History': 'clock',
  'System Status': 'pulse',
  Profile: 'user',
};

export function tabsForRole(role) {
  return [...(role === 'management' ? MANAGEMENT_TABS : EMPLOYEE_TABS), 'Profile'];
}

/** The black card above the nav: total brokerage and its week-on-week change. */
function BrokerageSummary({ role }) {
  const data = useDashboard();
  const [hidden, setHidden] = useState(false);

  const total = role === 'management' ? data?.totals.brokerage : data?.totalBrokerage;

  return (
    <div className="summary-card">
      <div>
        <span>Total brokerage</span>
        <b>{total == null ? '—' : hidden ? '••••••' : fmtINR(total)}</b>
      </div>
      <div className="summary-side">
        <button onClick={() => setHidden((v) => !v)} aria-label={hidden ? 'Show amount' : 'Hide amount'}>
          <Icon name={hidden ? 'eyeOff' : 'eye'} size={14} />
        </button>
        {data?.charts && <Change value={weekChange(data.charts.revenueTrend)} />}
      </div>
    </div>
  );
}

export default function Sidebar({ role, tab, onSelect, onLogout }) {
  const navButton = (name) => (
    <button key={name} className={name === tab ? 'active' : ''} onClick={() => onSelect(name)}>
      <Icon name={ICONS[name]} />
      {name}
    </button>
  );

  return (
    <aside className="sidebar">
      <Wordmark />

      <BrokerageSummary role={role} />

      <nav className="sidebar-nav">
        {(role === 'management' ? MANAGEMENT_TABS : EMPLOYEE_TABS).map(navButton)}
      </nav>

      <div className="sidebar-footer sidebar-nav">
        {navButton('Profile')}
        <button onClick={onLogout}>
          <Icon name="logout" />
          Log out
        </button>
      </div>
    </aside>
  );
}

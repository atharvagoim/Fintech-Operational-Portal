// Renders a completely different nav list depending on role - this is what makes
// "employee attempting to reach a management page" a non-event on the frontend:
// the tab simply doesn't exist in their sidebar. The real enforcement is still on
// the backend (every management route is requireRole('management')); this is just
// so an employee is never even shown a link to something they'd get a 403 from.
const EMPLOYEE_TABS = ['Dashboard', 'My Clients', 'My Trades', 'My Incentives', 'Profile'];
const MANAGEMENT_TABS = ['Dashboard', 'Clients', 'Trades', 'Employees', 'Mappings', 'Incentives', 'Sync History', 'System Status', 'Profile'];

export function tabsForRole(role) {
  return role === 'management' ? MANAGEMENT_TABS : EMPLOYEE_TABS;
}

export default function Sidebar({ role, tab, onSelect, user, onLogout }) {
  const tabs = tabsForRole(role);
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="sidebar-brand-mark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path d="M3 12L9 6L13 10L21 2" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M15 2H21V8" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div>
          <div className="sidebar-brand-title">Arham Fintech</div>
          <div className="sidebar-brand-subtitle">{role === 'management' ? 'Operations Portal' : 'RM Workspace'}</div>
        </div>
      </div>

      <nav className="sidebar-nav">
        {tabs.map((t) => (
          <button key={t} className={t === tab ? 'active' : ''} onClick={() => onSelect(t)}>{t}</button>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div className="sidebar-user">
          <div className="sidebar-user-name">{user.name}</div>
          <div className={`role-pill role-${role}`}>{role === 'management' ? 'Management' : 'Relationship Manager'}</div>
        </div>
        <button className="logout-btn" onClick={onLogout}>Log out</button>
      </div>
    </aside>
  );
}

// Renders a completely different nav list depending on role - this is what makes
// "employee attempting to reach a management page" a non-event on the frontend:
// the tab simply doesn't exist in their sidebar. The real enforcement is still on
// the backend (every management route is requireRole('management')); this is just
// so an employee is never even shown a link to something they'd get a 403 from.
//
// Grouped rather than one flat list of nine buttons - matches how the data itself
// is grouped (overview vs. the record-level screens vs. operations/account).
const EMPLOYEE_GROUPS = [
  { label: 'Overview', tabs: ['Dashboard'] },
  { label: 'My Work', tabs: ['My Clients', 'My Trades', 'My Incentives'] },
  { label: 'Account', tabs: ['Profile'] },
];
const MANAGEMENT_GROUPS = [
  { label: 'Overview', tabs: ['Dashboard'] },
  { label: 'Records', tabs: ['Clients', 'Trades', 'Employees', 'Mappings', 'Incentives'] },
  { label: 'Operations', tabs: ['Sync History', 'System Status'] },
  { label: 'Account', tabs: ['Profile'] },
];

function groupsForRole(role) {
  return role === 'management' ? MANAGEMENT_GROUPS : EMPLOYEE_GROUPS;
}

export function tabsForRole(role) {
  return groupsForRole(role).flatMap((g) => g.tabs);
}

export default function Sidebar({ role, tab, onSelect, user, onLogout }) {
  const groups = groupsForRole(role);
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
        {groups.map((g) => (
          <div className="sidebar-group" key={g.label}>
            <div className="sidebar-group-label">{g.label}</div>
            {g.tabs.map((t) => (
              <button key={t} className={t === tab ? 'active' : ''} onClick={() => onSelect(t)}>{t}</button>
            ))}
          </div>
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

import { useState } from 'react';
import Icon from './Icons';

export default function TopBar({ user, onSearch }) {
  const [q, setQ] = useState('');
  const isManagement = user.role === 'management';
  const initials = user.name.split(' ').map((part) => part[0]).slice(0, 2).join('');

  function submit(e) {
    e.preventDefault();
    if (q.trim()) onSearch(q.trim());
  }

  return (
    <header className="topbar">
      <form className="topbar-search" onSubmit={submit} role="search">
        <Icon name="search" size={15} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search"
          placeholder={isManagement ? 'Search clients by name, ID or PAN, then press Enter' : 'Search your trades by symbol or client, then press Enter'}
        />
      </form>
      <div className="topbar-user">
        <span className="avatar">{initials}</span>
        <div>
          <b>{user.name}</b>
          <p className="muted">{isManagement ? 'Management' : 'Relationship Manager'}</p>
        </div>
      </div>
    </header>
  );
}

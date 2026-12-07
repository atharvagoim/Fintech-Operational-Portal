import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';

// Shared by both roles - GET /api/profile always returns only the caller's own
// record (there is no id parameter to this endpoint at all).
export default function Profile() {
  const [profile, setProfile] = useState(null);

  const load = useCallback(() => { api.profile().then(setProfile).catch(() => {}); }, []);
  useEffect(load, [load]);

  if (!profile) return <p>Loading…</p>;

  return (
    <div>
      <h2>Profile</h2>
      <table className="profile-table">
        <tbody>
          <tr><th>Name</th><td>{profile.name}</td></tr>
          <tr><th>Employee ID</th><td>{profile.id}</td></tr>
          <tr><th>Email</th><td>{profile.email}</td></tr>
          <tr><th>Role</th><td>{profile.role === 'management' ? 'Management' : 'Relationship Manager'}</td></tr>
          {profile.role !== 'management' && (
            <>
              <tr><th>Assigned Clients</th><td>{profile.assignedClients}</td></tr>
              <tr><th>Incentive Rate</th><td>{(profile.incentiveRate * 100).toFixed(1)}%</td></tr>
            </>
          )}
          <tr><th>Last Login</th><td>{profile.lastLogin ? new Date(profile.lastLogin).toLocaleString() : 'This is your first login'}</td></tr>
          <tr><th>Account Created</th><td>{profile.accountCreatedAt ? new Date(profile.accountCreatedAt).toLocaleString() : '—'}</td></tr>
          <tr><th>Employee Record Last Changed</th><td>{new Date(profile.lastSyncedAt).toLocaleString()}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

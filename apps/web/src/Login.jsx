import { useState } from 'react';
import { useAuth } from './AuthContext';
import Icon from './Icons';
import Wordmark from './Wordmark';

// One seeded account per role. They use the default password, so they stop working
// if DEFAULT_EMPLOYEE_PASSWORD is changed.
const DEMO_PASSWORD = 'password123';
const DEMO_ACCOUNTS = [
  { id: 'EMP001', role: 'Management', icon: 'briefcase' },
  { id: 'EMP004', role: 'Relationship Manager', icon: 'users' },
];

// Floating labels on the brand panel; each names something the portal does.
const HIGHLIGHTS = [
  { text: 'Live BSE market data', position: 'top-right' },
  { text: 'Role-based access', position: 'top-left' },
  { text: 'Incentive tracking', position: 'bottom-right' },
  { text: 'On-demand sync', position: 'bottom-left' },
];

function BrandPanel() {
  return (
    <section className="login-hero">
      <Wordmark />

      {HIGHLIGHTS.map((h) => (
        <span className={`login-float ${h.position}`} key={h.text}>{h.text}</span>
      ))}

      <div className="login-headline">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2c.8 5.600 4.400 9.200 10 10-5.600.8-9.200 4.400-10 10-.8-5.600-4.400-9.200-10-10 5.600-.8 9.200-4.400 10-10Z" />
        </svg>
        <h2>Your whole book,<br />one clear view</h2>
        <div className="login-people">
          <div aria-hidden="true">
            {['AI', 'KG', 'MR', 'PS', 'NJ'].map((initials) => <span key={initials}>{initials}</span>)}
          </div>
          <p>Relationship managers and management, each with their own workspace</p>
        </div>
      </div>

      <footer>
        <span>© {new Date().getFullYear()} Vexa Fintech. All rights reserved.</span>
        <span>Internal use only</span>
      </footer>
    </section>
  );
}

export default function Login() {
  const { login } = useAuth();
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function signIn(id, secret) {
    setError('');
    setBusy(true);
    try {
      await login(id, secret);
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    signIn(employeeId.trim().toUpperCase(), password);
  }

  return (
    <div className="login-screen">
      <BrandPanel />

      <main className="login-side">
        <form className="login-card" onSubmit={handleSubmit}>
          <Wordmark />
          <h1>Welcome back!</h1>
          <p className="login-subtitle">Sign in to see your clients, trades and incentives, with live market data in one place.</p>

          <label>
            <span>Employee ID<em>*</em></span>
            <input
              autoFocus
              autoComplete="username"
              placeholder="Enter your employee ID"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            />
          </label>

          <label>
            <span>Password<em>*</em></span>
            <div className="login-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="login-input-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={16} />
              </button>
            </div>
          </label>

          {error && <p className="login-error" role="alert">{error}</p>}

          <button type="submit" className="login-submit" disabled={busy || !employeeId.trim() || !password}>
            {busy ? 'Signing in…' : 'Sign In'}
          </button>

          <div className="login-divider"><span>or try a demo account</span></div>
          <div className="demo-accounts">
            {DEMO_ACCOUNTS.map((account) => (
              <button type="button" key={account.id} disabled={busy} onClick={() => signIn(account.id, DEMO_PASSWORD)}>
                <Icon name={account.icon} size={16} />
                {account.role}
              </button>
            ))}
          </div>
        </form>
      </main>
    </div>
  );
}

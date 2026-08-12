import { useState } from 'react';
import { useAuth } from './AuthContext';
import LoginSkyline from './LoginSkyline';

function PersonIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="8" r="4" stroke="currentColor" strokeWidth="2" />
      <path d="M4 20c0-4.4 3.6-7 8-7s8 2.6 8 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function LockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function EyeIcon({ off }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
      {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
    </svg>
  );
}
function ArrowIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function CopyIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
      <rect x="9" y="9" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export default function Login() {
  const { login } = useAuth();
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(employeeId.trim().toUpperCase(), password);
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  async function copyDefaultPassword() {
    try {
      await navigator.clipboard.writeText('password123');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable (e.g. insecure context) - nothing to fall
      // back to here, the password is already shown as plain text.
    }
  }

  return (
    <div className="login-screen">
      <div className="login-visual">
        <div className="login-visual-arc" />
        <div className="login-visual-content">
          <div className="login-brand">
            <div className="login-brand-line1">ARHAM</div>
            <div className="login-brand-line2">FINTECH</div>
          </div>
          <div className="login-visual-rule" />
          <h1>Building intelligent<br />financial solutions.</h1>
          <p>Secure. Reliable. Future-ready.</p>
        </div>
        <LoginSkyline />
      </div>

      <div className="login-form-panel">
        <form className="login-card" onSubmit={handleSubmit}>
          <h1>Welcome Back</h1>
          <p className="login-subtitle">Sign in to access your Arham Fintech account</p>

          <label>
            <span>Employee ID</span>
            <div className="login-input-wrap">
              <PersonIcon />
              <input
                autoFocus
                placeholder="Enter your employee ID"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
              />
            </div>
          </label>

          <label>
            <span>Password</span>
            <div className="login-input-wrap">
              <LockIcon />
              <input
                type={showPassword ? 'text' : 'password'}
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
                <EyeIcon off={showPassword} />
              </button>
            </div>
          </label>

          {error && <p className="login-error">{error}</p>}

          <button type="submit" className="login-submit" disabled={busy}>
            {busy ? 'Signing in…' : <>Sign In <ArrowIcon /></>}
          </button>

          <div className="login-hint-rule" />
          <p className="hint login-hint">
            Default password for every seeded employee is
            <button type="button" className="login-copy" onClick={copyDefaultPassword}>
              <code>password123</code> <CopyIcon />
            </button>
            {copied && <span className="login-copied">Copied</span>}
          </p>
        </form>
      </div>
    </div>
  );
}

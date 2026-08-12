import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setToken, setUnauthorizedHandler } from './api';

const AuthContext = createContext(null);

const STORAGE_KEY = 'arham_portal_auth';

function loadStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// Holds the logged-in employee's identity + JWT. Every protected screen reads
// "who am I" from here (never from a manually-picked employee dropdown) - the
// server independently re-derives the same identity from the token on every
// request, so this is just the client-side mirror of that, not the source of truth.
export function AuthProvider({ children }) {
  // Set synchronously (not in a useEffect): child components' effects run before
  // a parent's, so an effect-based setToken() here would let the very first
  // authenticated request after login go out with no token, get a 401, and
  // immediately log the user back out via the unauthorized handler below.
  const [auth, setAuth] = useState(() => {
    const stored = loadStored();
    setToken(stored?.token || null);
    return stored;
  });

  const login = useCallback(async (employeeId, password) => {
    const result = await api.login(employeeId, password);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(result));
    setToken(result.token);
    setAuth(result);
    return result;
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setToken(null);
    setAuth(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
  }, [logout]);

  return (
    <AuthContext.Provider value={{ user: auth?.user || null, token: auth?.token || null, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

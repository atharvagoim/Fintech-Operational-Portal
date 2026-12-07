// One shared copy of /api/dashboard. The sidebar card and the dashboard screen
// use the same request, returning to the screen shows the last data instantly,
// and a burst of sync events causes a single refetch.
import { useEffect, useState } from 'react';
import { api, getToken } from './api';
import { subscribeSync } from './useLiveSync';

const FRESH_MS = 5000;
const listeners = new Set();
let cache = { token: null, data: null, at: 0 };
let inflight = null;
let again = false;
let timer = null;
let unsubscribe = null;

const current = () => (cache.token === getToken() ? cache.data : null); // never another user's

export function refreshDashboard() {
  if (inflight) {
    again = true; // something changed mid-request: fetch once more afterwards
    return inflight;
  }
  const token = getToken();
  inflight = api.dashboard()
    .then((data) => {
      cache = { token, data, at: Date.now() };
      if (token === getToken()) listeners.forEach((listener) => listener(data));
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
      if (again) {
        again = false;
        refreshDashboard();
      }
    });
  return inflight;
}

function onSync(event) {
  // Skip a change the data on screen already includes.
  const seen = current()?.sync.status[event.resource]?.last_changed_at;
  if (event.type === 'resource:updated' && seen === event.syncedAt) return;
  clearTimeout(timer);
  timer = setTimeout(refreshDashboard, 100);
}

export function useDashboard() {
  const [data, setData] = useState(current);

  useEffect(() => {
    listeners.add(setData);
    unsubscribe ??= subscribeSync(onSync);
    if (current()) setData(current());
    if (!current() || Date.now() - cache.at > FRESH_MS) {
      if (!inflight) refreshDashboard();
    }
    return () => {
      listeners.delete(setData);
      if (!listeners.size) {
        unsubscribe?.();
        unsubscribe = null;
        clearTimeout(timer);
      }
    };
  }, []);

  return data;
}

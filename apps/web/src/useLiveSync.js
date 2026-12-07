// One shared watcher for sync status. There is no polling interval: it asks the
// server when the app opens, when the tab regains focus, on navigation, and - only
// while a pull is in flight - again at the time the server suggests
// (nextCheckInMs). Once the data is fresh it sends nothing.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';

const RESOURCES = ['clients', 'trades', 'employees', 'mappings'];
const MIN_GAP_MS = 10_000;
const RETRY_MS = 15_000;

const statusListeners = new Set();
const eventListeners = new Set();
let current = null;
let timer = null;
let inflight = null;
let checkedAt = 0;

function schedule(ms) {
  clearTimeout(timer);
  // A hidden tab waits; focus will check again.
  if (ms != null && !document.hidden && statusListeners.size) timer = setTimeout(refreshSync, ms);
}

function apply(next) {
  const before = current;
  current = next;
  statusListeners.forEach((listener) => listener(next));
  for (const resource of RESOURCES) {
    // First answer: screens loaded alongside it may have read the tables before
    // that very request filled them, so tell them once to read again.
    if (!before) {
      const syncedAt = next[resource]?.last_changed_at;
      if (syncedAt) eventListeners.forEach((listener) => listener({ type: 'resource:updated', resource, syncedAt, initial: true }));
      continue;
    }
    const a = before[resource];
    const b = next[resource];
    const events = [];
    if (a?.status !== b?.status || a?.last_success_at !== b?.last_success_at) {
      events.push({ type: 'sync:status', resource, status: b?.status });
    }
    // Only when rows really changed, so screens don't refetch identical data.
    if (a?.last_changed_at !== b?.last_changed_at) {
      events.push({ type: 'resource:updated', resource, syncedAt: b?.last_changed_at });
    }
    for (const event of events) eventListeners.forEach((listener) => listener(event));
  }
}

export function refreshSync() {
  if (inflight) return inflight;
  clearTimeout(timer);
  checkedAt = Date.now();
  inflight = api.syncStatus()
    .then((next) => {
      if (!statusListeners.size) return; // logged out meanwhile
      apply(next);
      schedule(next.nextCheckInMs);
    })
    .catch(() => schedule(current?.nextCheckInMs != null ? RETRY_MS : null))
    .finally(() => { inflight = null; });
  return inflight;
}

/** For frequent triggers (focus, navigation). */
export function refreshSyncIfOld() {
  if (!document.hidden && Date.now() - checkedAt > MIN_GAP_MS) refreshSync();
}

function onVisible() {
  if (document.hidden) clearTimeout(timer);
  else if (current?.nextCheckInMs != null) refreshSync();
  else refreshSyncIfOld();
}

/** The latest sync status. Mounting the first subscriber starts watching. */
export function useSyncStatus() {
  const [status, setStatus] = useState(current);

  useEffect(() => {
    statusListeners.add(setStatus);
    if (statusListeners.size === 1) {
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('focus', refreshSyncIfOld);
      refreshSync();
    }
    return () => {
      statusListeners.delete(setStatus);
      if (!statusListeners.size) {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('focus', refreshSyncIfOld);
        clearTimeout(timer);
        current = null;
        checkedAt = 0;
      }
    };
  }, []);

  return status;
}

/** Same events as useLiveSync, outside React. Returns an unsubscribe function. */
export function subscribeSync(listener) {
  eventListeners.add(listener);
  return () => { eventListeners.delete(listener); };
}

/** Calls onEvent for "sync:status" and "resource:updated" changes. */
export function useLiveSync(onEvent) {
  const handlerRef = useRef(onEvent);
  useEffect(() => { handlerRef.current = onEvent; });

  useEffect(() => {
    const listener = (event) => handlerRef.current?.(event);
    eventListeners.add(listener);
    return () => { eventListeners.delete(listener); };
  }, []);
}

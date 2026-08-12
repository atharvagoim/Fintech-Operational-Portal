// A simple in-process mutex around "a BSE sync cycle is running". Shared by the
// perpetual background loop and the manual /api/sync/trigger endpoint so at most
// one sync (of either origin) is ever in flight - satisfies "prevent concurrent
// syncs" without needing an external lock service, since this is a single Node
// process. Reads/writes to the flag happen synchronously (no await between them),
// so there's no window for two callers to both see it free and both proceed.
let held = false;
let heldBy = null; // 'auto' | 'manual'

export function tryAcquire(trigger) {
  if (held) return false;
  held = true;
  heldBy = trigger;
  return true;
}

export function release() {
  held = false;
  heldBy = null;
}

export function isLocked() {
  return held;
}

export function lockedBy() {
  return heldBy;
}

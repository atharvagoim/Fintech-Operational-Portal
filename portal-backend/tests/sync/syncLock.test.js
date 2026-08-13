import { describe, it, expect, beforeEach } from 'vitest';
import * as syncLock from '../../src/syncLock.js';

// syncLock is a module-level singleton (in-process mutex), so we reset its
// state between tests by simply releasing it - there's no other way in or
// out of its internal flags, which is exactly what we want to exercise.
beforeEach(() => {
  if (syncLock.isLocked()) syncLock.release();
});

describe('syncLock (single-sync mutex)', () => {
  it('is unlocked initially', () => {
    expect(syncLock.isLocked()).toBe(false);
    expect(syncLock.lockedBy()).toBeNull();
  });

  it('acquires successfully when free', () => {
    expect(syncLock.tryAcquire('auto')).toBe(true);
    expect(syncLock.isLocked()).toBe(true);
    expect(syncLock.lockedBy()).toBe('auto');
  });

  it('a second acquire attempt fails while the lock is held - only one sync executes', () => {
    expect(syncLock.tryAcquire('auto')).toBe(true);
    expect(syncLock.tryAcquire('manual')).toBe(false);
    // still held by the original owner
    expect(syncLock.lockedBy()).toBe('auto');
  });

  it('releases and becomes acquirable again', () => {
    syncLock.tryAcquire('manual');
    syncLock.release();
    expect(syncLock.isLocked()).toBe(false);
    expect(syncLock.tryAcquire('auto')).toBe(true);
  });

  it('release() is safe to call even when not held (no deadlock / no throw)', () => {
    expect(() => syncLock.release()).not.toThrow();
    expect(syncLock.isLocked()).toBe(false);
  });

  it('a rapid sequence of acquire/release cycles never leaves the lock stuck held', () => {
    for (let i = 0; i < 20; i++) {
      expect(syncLock.tryAcquire('auto')).toBe(true);
      syncLock.release();
    }
    expect(syncLock.isLocked()).toBe(false);
  });
});

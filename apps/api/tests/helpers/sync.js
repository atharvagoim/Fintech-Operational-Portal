import { tick, triggerManualSync, getSyncStatus } from '../../src/syncEngine.js';

/** Queues a manual cycle and ticks until it finishes. */
export async function runCycle(maxTicks = 30) {
  await triggerManualSync();
  for (let i = 0; i < maxTicks; i++) {
    await tick();
    if (!(await getSyncStatus()).lockHeldBy) return;
  }
  throw new Error('sync cycle did not finish');
}

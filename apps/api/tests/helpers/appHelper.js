import { createApp } from '../../src/app.js';

/** Fresh Express app for supertest - no listener, and no sync side effects. */
export function buildApp() {
  return createApp();
}

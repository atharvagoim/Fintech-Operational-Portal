import { createApp } from '../../src/app.js';

/** Fresh Express app instance for supertest - no HTTP listener, no WebSocket
    hub, no sync loop started (those all live in server.js, not app.js). */
export function buildApp() {
  return createApp();
}

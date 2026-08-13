// Process entrypoint: wraps the Express app (see app.js) in a real HTTP server,
// attaches the WebSocket hub, and starts the perpetual sync loop. Routing and
// middleware live in app.js so tests can exercise the app directly (via
// supertest) without also booting a listener, WebSocket server, or the
// background sync loop as a side effect of importing it.
import http from 'node:http';
import { createApp } from './app.js';
import { initWsHub } from './wsHub.js';
import { startSyncLoop } from './syncEngine.js';

const PORT = process.env.PORT || 4000;
const PULL_DELAY_HINT_MS = Number(process.env.MOCK_PULL_DELAY_HINT_MS || 10 * 60 * 1000);

const app = createApp();
const server = http.createServer(app);
initWsHub(server);

server.listen(PORT, () => {
  console.log(`Portal backend listening on :${PORT}`);
  // Kick off the perpetual, event-driven sync loop (not a cron job - see syncEngine.js).
  startSyncLoop({ pullDelayHintMs: PULL_DELAY_HINT_MS });
});

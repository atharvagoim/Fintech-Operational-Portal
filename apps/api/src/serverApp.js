// The whole server side: the mock BSE feed and the portal API in one Express
// app. Used by the Vercel Function (api/index.js) and local dev (server.js).
import express from 'express';
import { createMockBseApp } from '@portal/mock-bse';
import { createApp } from './app.js';
import { tick } from './syncEngine.js';

// Awaited only by /api/sync-status, a background request: page data never waits
// on BSE. A failed step must not break the status response.
async function advanceSync() {
  await tick().catch((err) => console.error('[sync]', err));
}

export function createServerApp() {
  const server = express();
  server.use('/api/mock-bse', createMockBseApp());
  server.use(createApp({ onActivity: advanceSync }));
  return server;
}

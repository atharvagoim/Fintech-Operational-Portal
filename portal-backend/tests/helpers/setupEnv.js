// Global Vitest setup file - runs once per test FILE, before that file's own
// imports resolve (Vitest's `isolate: true` gives every test file a fresh
// module registry, so this file itself is re-evaluated fresh per test file
// too). That's exactly the property we need: src/db.js reads
// PORTAL_DB_PATH at import time and creates a SQLite file there, so setting
// a fresh, unique path here - before any test file imports src/db.js
// (directly or transitively through src/app.js) - gives every test file its
// own throwaway database. Test files never share state or race each other.
import { afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dbPath = path.join(
  os.tmpdir(),
  `arham-portal-test-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.sqlite`,
);

process.env.PORTAL_DB_PATH = dbPath;
process.env.JWT_SECRET = 'test-jwt-secret-do-not-use-in-prod';
process.env.JWT_EXPIRES_IN = '8h';
process.env.DEFAULT_EMPLOYEE_PASSWORD = 'password123';
// Point at a BSE URL nothing is listening on - any test that reaches the real
// network (rather than mocking src/bseClient.js) is a test bug, and this
// makes that fail fast instead of hanging.
process.env.BSE_API_URL = process.env.BSE_API_URL || 'http://127.0.0.1:1';
process.env.MAX_SYNC_RETRIES = process.env.MAX_SYNC_RETRIES || '3';

afterAll(() => {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { fs.unlinkSync(dbPath + suffix); } catch { /* already gone / never created */ }
  }
});

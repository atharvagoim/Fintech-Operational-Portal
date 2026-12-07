// Runs before each test file. With DATABASE_URL unset, src/db.js starts a fresh
// in-memory Postgres per file, so tests never share state - and, importantly,
// can never wipe a real database.
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
process.env.JWT_SECRET = 'test-jwt-secret-do-not-use-in-prod';
process.env.JWT_EXPIRES_IN = '8h';
process.env.DEFAULT_EMPLOYEE_PASSWORD = 'password123';
// Nothing listens here: a test that reaches the network is a test bug.
process.env.BSE_API_URL = 'http://127.0.0.1:1';
process.env.MAX_SYNC_RETRIES = '3';
process.env.SYNC_BACKOFF_BASE_MS = '0';

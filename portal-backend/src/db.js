// Uses Node's built-in SQLite module (node:sqlite, stable since Node 22) instead of
// a native addon like better-sqlite3. This avoids native compilation entirely - no
// node-gyp, no prebuilt-binary lookup, no Visual Studio / Xcode build tools required
// on the machine running this - it just works with any Node 22+ install.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.PORTAL_DB_PATH || path.join(__dirname, '..', 'portal.sqlite');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');

// This is the portal's own local read-replica of BSE + internal-app data.
// Every screen in Part B reads ONLY from here, never live from BSE - that's what
// makes sub-1-second loads possible even when BSE is slow or completely down.
db.exec(`
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pan TEXT NOT NULL,
  segment TEXT NOT NULL,
  city TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  price REAL NOT NULL,
  brokerage REAL NOT NULL,
  trade_date TEXT NOT NULL,
  synced_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trades_client ON trades(client_id);
CREATE INDEX IF NOT EXISTS idx_trades_date ON trades(trade_date);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  incentive_rate REAL NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mappings (
  employee_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (employee_id, client_id)
);

-- One row per resource type; tracks the state of the ingestion pipeline so the UI
-- can show "data as of ..." and so the orchestrator knows what to do after a restart.
-- status: 'idle' | 'running' | 'retrying' | 'failed' | 'completed'
CREATE TABLE IF NOT EXISTS sync_state (
  resource TEXT PRIMARY KEY,     -- 'clients' | 'trades' | 'employees' | 'mappings'
  status TEXT NOT NULL,
  last_success_at TEXT,
  last_attempt_at TEXT,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  current_job_id TEXT
);

-- Login credentials for the portal, keyed to the employee id synced from the
-- internal-app feed. Auto-provisioned (see syncEngine.js) the first time an
-- employee is seen, with a default password - this is a demo auth story, not a
-- real user-management system, but it's enough to back real JWT issuance/checks.
CREATE TABLE IF NOT EXISTS credentials (
  employee_id TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Staging tables: BSE pulls land here first, get validated as a whole batch, and
-- only get copied into the real clients/trades tables in one atomic transaction
-- once validation passes. If a pull or validation fails, the staging rows for that
-- batch are discarded and production data is left completely untouched - readers
-- never see a partially-imported table.
CREATE TABLE IF NOT EXISTS clients_staging (
  batch_id TEXT NOT NULL,
  id TEXT,
  name TEXT,
  pan TEXT,
  segment TEXT,
  city TEXT,
  created_at TEXT,
  raw TEXT NOT NULL,
  valid INTEGER NOT NULL DEFAULT 0,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_clients_staging_batch ON clients_staging(batch_id);

CREATE TABLE IF NOT EXISTS trades_staging (
  batch_id TEXT NOT NULL,
  id TEXT,
  client_id TEXT,
  symbol TEXT,
  side TEXT,
  quantity INTEGER,
  price REAL,
  brokerage REAL,
  trade_date TEXT,
  raw TEXT NOT NULL,
  valid INTEGER NOT NULL DEFAULT 0,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_trades_staging_batch ON trades_staging(batch_id);

-- Audit trail of every sync attempt (one row per resource pull-to-completion or
-- pull-to-gave-up), for the Sync History screen and the dashboard's metrics.
CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  resource TEXT NOT NULL,             -- 'clients' | 'trades' | 'employees' | 'mappings'
  trigger TEXT NOT NULL,              -- 'auto' | 'manual'
  status TEXT NOT NULL,                -- 'success' | 'failed'
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  records_processed INTEGER NOT NULL DEFAULT 0,
  records_inserted INTEGER NOT NULL DEFAULT 0,
  records_updated INTEGER NOT NULL DEFAULT 0,
  records_failed INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_started ON sync_runs(started_at DESC);
`);

const resources = ['clients', 'trades', 'employees', 'mappings'];
const insertState = db.prepare(`INSERT OR IGNORE INTO sync_state (resource, status, consecutive_failures) VALUES (?, 'idle', 0)`);
for (const r of resources) insertState.run(r);

// node:sqlite has no built-in db.transaction() helper (unlike better-sqlite3) -
// this is the manual equivalent, used anywhere multiple writes must be atomic.
export function runInTransaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export default db;

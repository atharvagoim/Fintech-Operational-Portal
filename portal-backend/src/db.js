import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.PORTAL_DB_PATH || path.join(__dirname, '..', 'portal.sqlite');

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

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
CREATE TABLE IF NOT EXISTS sync_state (
  resource TEXT PRIMARY KEY,     -- 'clients' | 'trades' | 'employees' | 'mappings'
  status TEXT NOT NULL,          -- 'idle' | 'pulling' | 'retrying' | 'error'
  last_success_at TEXT,
  last_attempt_at TEXT,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  current_job_id TEXT
);
`);

const resources = ['clients', 'trades', 'employees', 'mappings'];
const insertState = db.prepare(`INSERT OR IGNORE INTO sync_state (resource, status, consecutive_failures) VALUES (?, 'idle', 0)`);
for (const r of resources) insertState.run(r);

export default db;

// The portal's local read-replica of BSE + internal-app data, plus sync state.
// Every screen reads only from here, never live from BSE.
export const SCHEMA_VERSION = 2;

const TABLES = ['portal_meta', 'clients', 'trades', 'employees', 'mappings', 'sync_state', 'sync_control', 'credentials', 'sync_runs'];

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS portal_meta (version INTEGER NOT NULL);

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
  price DOUBLE PRECISION NOT NULL,
  brokerage DOUBLE PRECISION NOT NULL,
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
  incentive_rate DOUBLE PRECISION NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mappings (
  employee_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (employee_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_mappings_client ON mappings(client_id);

-- One row per resource, for the sync banner.
-- status: 'idle' | 'running' | 'retrying' | 'failed' | 'completed'
CREATE TABLE IF NOT EXISTS sync_state (
  resource TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  last_success_at TEXT,
  last_attempt_at TEXT,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  current_job_id TEXT
);
ALTER TABLE sync_state ADD COLUMN IF NOT EXISTS last_changed_at TEXT;
ALTER TABLE sync_state ADD COLUMN IF NOT EXISTS pending BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sync_state ADD COLUMN IF NOT EXISTS attempt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_state ADD COLUMN IF NOT EXISTS job_started_at TEXT;
ALTER TABLE sync_state ADD COLUMN IF NOT EXISTS check_after BIGINT NOT NULL DEFAULT 0;
INSERT INTO sync_state (resource, status) VALUES
  ('clients','idle'), ('trades','idle'), ('employees','idle'), ('mappings','idle')
  ON CONFLICT (resource) DO NOTHING;

-- One row: whether a sync cycle is in flight, and when the last one ended.
CREATE TABLE IF NOT EXISTS sync_control (
  id INTEGER PRIMARY KEY,
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  cycle_trigger TEXT,            -- 'auto' | 'manual' | NULL when no cycle is running
  lock_token TEXT,
  locked_until BIGINT NOT NULL DEFAULT 0
);
ALTER TABLE sync_control ADD COLUMN IF NOT EXISTS last_finished_at BIGINT NOT NULL DEFAULT 0;
INSERT INTO sync_control (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS credentials (
  employee_id TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  resource TEXT NOT NULL,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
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

-- Supabase exposes public tables over its REST API to the anon key. RLS with no
-- policies blocks that entirely; this server connects as the owner and is unaffected.
${TABLES.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n')}

DELETE FROM portal_meta;
INSERT INTO portal_meta (version) VALUES (${SCHEMA_VERSION});
`;

// Uses Node's built-in SQLite module (node:sqlite, stable since Node 22) instead of
// a native addon like better-sqlite3. This avoids native compilation entirely - no
// node-gyp, no prebuilt-binary lookup, no Visual Studio / Xcode build tools required
// on the machine running this - it just works with any Node 22+ install.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.BSE_DB_PATH || path.join(__dirname, '..', 'bse.sqlite');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pan TEXT NOT NULL,
  segment TEXT NOT NULL,
  city TEXT NOT NULL,
  created_at TEXT NOT NULL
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
  FOREIGN KEY (client_id) REFERENCES clients(id)
);
CREATE INDEX IF NOT EXISTS idx_trades_client ON trades(client_id);
CREATE INDEX IF NOT EXISTS idx_trades_date ON trades(trade_date);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL,           -- 'rm' | 'management'
  incentive_rate REAL NOT NULL  -- fraction of brokerage, e.g. 0.10
);

CREATE TABLE IF NOT EXISTS mappings (
  employee_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  PRIMARY KEY (employee_id, client_id)
);
`);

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

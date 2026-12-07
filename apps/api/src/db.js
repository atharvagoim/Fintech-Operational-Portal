// Postgres access. With DATABASE_URL set this talks to Supabase (or any
// Postgres) through `pg`; without it (local dev, tests) it runs PGlite, a real
// Postgres compiled to WASM, in memory. Same SQL either way.
import { SCHEMA_SQL, SCHEMA_VERSION } from './schema.js';

const INT8 = 20; // COUNT(*), SUM(int) - parse to JS numbers, not strings
const NUMERIC = 1700; // AVG()

let driverPromise = null;

async function createPgDriver(url) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(INT8, Number);
  pg.types.setTypeParser(NUMERIC, Number);

  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const ca = process.env.DATABASE_CA_CERT;
  // sslmode in the URL would override the ssl object below.
  const connectionString = new URL(url);
  connectionString.searchParams.delete('sslmode');

  const pool = new pg.Pool({
    connectionString: connectionString.toString(),
    ssl: isLocal ? false : ca ? { ca: ca.replace(/\\n/g, '\n') } : { rejectUnauthorized: false },
    max: 5,
    // Reconnecting costs several round trips to a distant database.
    idleTimeoutMillis: 60_000,
    keepAlive: true,
    connectionTimeoutMillis: 10000,
  });
  pool.on('error', (err) => console.error('[db] idle client error', err.message));

  return {
    query: async (text, params) => (await pool.query(text, params)).rows,
    exec: (text) => pool.query(text),
    async transaction(fn) {
      const client = await pool.connect();
      const tx = {
        query: async (text, params) => (await client.query(text, params)).rows,
        exec: (text) => client.query(text),
      };
      try {
        await client.query('BEGIN');
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

async function createPgliteDriver() {
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite({ parsers: { [INT8]: Number, [NUMERIC]: Number } });
  const wrap = (q) => ({
    query: async (text, params) => (await q.query(text, params)).rows,
    exec: (text) => q.exec(text),
  });
  return { ...wrap(lite), transaction: (fn) => lite.transaction((tx) => fn(wrap(tx))) };
}

// Creates the tables on first use, so a fresh Supabase project needs no manual
// migration step. The advisory lock stops two cold starts racing each other.
async function migrate(driver) {
  const [{ present }] = await driver.query("SELECT to_regclass('portal_meta') IS NOT NULL AS present");
  if (present) {
    const rows = await driver.query('SELECT version FROM portal_meta');
    if (rows[0]?.version === SCHEMA_VERSION) return;
  }
  await driver.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(727274)');
    await tx.exec(SCHEMA_SQL);
  });
}

async function connect() {
  const url = process.env.DATABASE_URL;
  if (!url && process.env.VERCEL) {
    throw new Error('DATABASE_URL is not set. Add your Supabase connection string in Vercel environment variables.');
  }
  const driver = url ? await createPgDriver(url) : await createPgliteDriver();
  await migrate(driver);
  return driver;
}

function getDriver() {
  if (!driverPromise) {
    driverPromise = connect().catch((err) => {
      driverPromise = null; // retry on the next request
      throw err;
    });
  }
  return driverPromise;
}

// Lets queries use @name placeholders with a params object.
function bind(text, params) {
  if (Array.isArray(params)) return [text, params];
  const values = [];
  const positions = new Map();
  const sql = text.replace(/@(\w+)/g, (_, name) => {
    if (!positions.has(name)) {
      values.push(params[name] ?? null);
      positions.set(name, values.length);
    }
    return `$${positions.get(name)}`;
  });
  return [sql, values];
}

const helpers = (runner) => {
  const query = async (text, params = []) => (await runner()).query(...bind(text, params));
  return { query, one: async (text, params = []) => (await query(text, params))[0] };
};

export const { query, one } = helpers(getDriver);

export async function transaction(fn) {
  const driver = await getDriver();
  return driver.transaction((tx) => fn(helpers(() => tx)));
}

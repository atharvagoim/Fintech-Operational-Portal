// Local development entrypoint. On Vercel, api/index.js is used instead.
import { createServerApp } from './serverApp.js';

const PORT = process.env.PORT || 4000;

createServerApp().listen(PORT, () => {
  console.log(`Portal API listening on :${PORT} (database: ${process.env.DATABASE_URL ? 'Postgres' : 'in-memory PGlite'})`);
});

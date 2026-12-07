# Running this at 100× the data volume

Current scale: ~350 clients, ~5,000 trades, 20 employees. At 100×: ~35,000 clients, ~500,000 trades, ~2,000 employees — and BSE is presumably still slow, still capped at 30s per request, still ~20% failure-prone.

**Full-table pulls stop being viable.** Pulling all 500k trades in one BSE job and re-upserting the whole set every cycle wastes bandwidth and stretches the "10-minute" pull to something much longer. Switch to incremental pulls: BSE should support `trades?since=<cursor>` (by trade id or an updated-at watermark), and the sync engine pulls only what's new/changed since the last successful cursor, persisting the cursor after each successful ingest so a crash-restart resumes rather than re-pulling everything.

**Postgres needs room to grow.** Bulk upserts of 500k rows in one statement are too large for a function's time limit. Chunk the import into staging tables and swap in one transaction, and add read replicas if read traffic grows.

**Request-driven ticks become a real job queue.** The sync only moves when the portal is in use. At 100x, move ingestion to a queue with workers (e.g. Vercel Queues or Workflows), partitioned by date or client range. Idempotent upserts remain what makes parallel and replayed workers safe.

**Status checks become push.** With very many users, move to a pub/sub service (e.g. Supabase Realtime) so updates are pushed to browsers.

**Reads get an index/cache pass.** "Trades filterable by client and date" against 500k rows is still fine with the existing indexes, but incentive computation (a `GROUP BY` join across employees → mappings → trades) should move from computed-on-every-request to a materialized/pre-aggregated table refreshed once per successful trades sync, rather than re-summing hundreds of thousands of rows per page view.

**Seeding/testing tooling scales too.** The mock's data generator needs a config flag for volume so CI/local dev can run at a smaller multiplier while staging runs the full 100x for load testing.

Net effect: the core design doesn't change — read-from-local-replica, async pull-as-job, idempotent upsert all still hold. What changes is which components can no longer be "one small in-process thing": ingestion becomes a partitioned queue, storage becomes a real database, and fan-out becomes a broker instead of an in-memory list.

# Running this at 100× the data volume

Current scale: ~350 clients, ~5,000 trades, 20 employees. At 100×: ~35,000 clients, ~500,000 trades, ~2,000 employees — and BSE is presumably still slow, still capped at 30s per request, still ~20% failure-prone.

**Full-table pulls stop being viable.** Pulling all 500k trades in one BSE job and re-upserting the whole set every cycle wastes bandwidth and stretches the "10-minute" pull to something much longer. Switch to incremental pulls: BSE should support `trades?since=<cursor>` (by trade id or an updated-at watermark), and the sync engine pulls only what's new/changed since the last successful cursor, persisting the cursor after each successful ingest so a crash-restart resumes rather than re-pulling everything.

**SQLite becomes the wrong storage engine.** Single-writer WAL SQLite is fine for the demo's write volume but won't hold up under 500k-row upserts plus concurrent reads from many portal users. Move `portal-backend`'s replica to Postgres (or MySQL), which also unlocks proper connection pooling and read replicas for the API tier if read traffic grows.

**One in-process worker becomes a real job queue.** Right now the sync engine is a single async loop inside one Node process. At 100x, split ingestion into a queue (e.g. BullMQ/SQS) with a small worker pool: one job type per resource per shard (e.g. partition trades by date range or client-id range), so multiple chunks can pull/retry in parallel without one slow chunk blocking the rest. Idempotent upserts remain the correctness anchor — that property doesn't change with scale, it's what makes parallel/replayed workers safe.

**WebSocket fan-out needs a broker.** Broadcasting to every connected browser tab from a single process's in-memory `wss.clients` doesn't scale past one backend instance. Move to a pub/sub layer (Redis pub/sub, or a managed service) so any backend instance can publish a "resource updated" event and any instance holding the relevant socket delivers it — this also lets `portal-backend` run as multiple horizontally-scaled instances behind a load balancer.

**Reads get an index/cache pass.** "Trades filterable by client and date" against 500k rows is still fine with the existing indexes, but incentive computation (a `GROUP BY` join across employees → mappings → trades) should move from computed-on-every-request to a materialized/pre-aggregated table refreshed once per successful trades sync, rather than re-summing hundreds of thousands of rows per page view.

**Seeding/testing tooling scales too.** The seed script would need batched inserts (already using a single transaction, which helps) and probably a config flag for volume so CI/local dev can run at a smaller multiplier while staging runs the full 100x for load testing.

Net effect: the core design doesn't change — read-from-local-replica, async pull-as-job, self-chaining orchestration, idempotent upsert, push-based UI updates all still hold. What changes is which components can no longer be "one small in-process thing": ingestion becomes a partitioned queue, storage becomes a real database, and fan-out becomes a broker instead of an in-memory list.

# Architecture — Arham Fintech Internal Operations Portal

## Diagram

```mermaid
flowchart LR
    subgraph BSE["Part A: Mock BSE API (slow, unreliable)"]
        BC["/bse/pulls/clients (POST)/"]
        BT["/bse/pulls/trades (POST)/"]
        BS["/bse/pulls/:id (GET status)/"]
        BR["/bse/pulls/:id/result (GET)/"]
    end

    subgraph INT["Internal app (fast, reliable)"]
        IE["/internal/employees/"]
        IM["/internal/mappings/"]
    end

    subgraph BACKEND["Part B backend"]
        SE["Sync Engine\n(self-chaining loop,\nretry + backoff,\nidempotent upsert)"]
        DB[("Local SQLite\nread replica")]
        API["REST API\n(reads DB only)"]
        WS["WebSocket hub"]
    end

    subgraph FE["Part B frontend (React)"]
        V1["Clients / Trades /\nMy Clients / Employees /\nIncentives views"]
    end

    SE -- "start pull, poll status,\nfetch result on success" --> BC & BT & BS & BR
    SE -- "fetch (instant)" --> IE & IM
    SE -- "idempotent upsert" --> DB
    SE -- "on new data" --> WS
    API -- "read-only queries" --> DB
    V1 -- "HTTP GET (page load)" --> API
    WS -- "resource:updated event" --> V1
    V1 -- "refetch just that\nresource on event" --> API
```

## Reasoning

**The constraint that shapes everything:** BSE pulls take 5–10 minutes; the network kills any single HTTP call after 30 seconds; ~20% of pulls fail partway. That rules out "call BSE and wait" anywhere in the request path a user can trigger, and it rules out the frontend or backend ever making BSE part of a synchronous read.

**1. Two clocks, cleanly separated.** BSE's clock (minutes, unreliable) only exists inside `portal-backend`'s sync engine. The user-facing clock (the API and the UI) only ever talks to `portal-backend`'s own SQLite database, which is always immediately available. This single decision is what satisfies hard requirement 1 (sub-1s loads, even if BSE is down) — a dead BSE simply means the "as of" timestamp on the sync banner stops advancing; no screen blocks or errors.

**2. BSE pulls as async jobs.** `POST /bse/pulls/clients` (or `/trades`) returns instantly with a job id (models "start a pull"); `GET /bse/pulls/:id` is a cheap, sub-second status check safe to poll repeatedly; `GET /bse/pulls/:id/result` returns the data once `status: succeeded`. This is the only way to represent a 10-minute operation without holding an HTTP connection open past the 30s ceiling.

**3. A self-chaining loop instead of a scheduler.** The assignment explicitly forbids cron/scheduler-style polling ("costly calling API every time"). `syncEngine.js` runs one perpetual async function: sync employees/mappings → pull+ingest clients → pull+ingest trades → loop. The next step only starts once the current one has actually resolved (success, or a failure that's been retried with backoff), so BSE traffic is driven by real completion events, not a fixed clock tick that fires whether or not there's anything new. On a mid-pull failure, the engine retries with exponential backoff (1s, 2s, 4s… capped at 30s) rather than hammering BSE immediately.

**4. Idempotent ingestion.** Every client/trade upsert keys off BSE's own stable `id` via `INSERT ... ON CONFLICT DO UPDATE`. A pull that fails at 70% and gets retried from scratch just re-writes the same rows with the same values on the retry — no duplicates, no partial/torn state visible to a reader, because each upsert transaction only commits after a pull fully succeeds and the whole result set is ingested atomically.

**5. Push, not poll, to the browser.** After each successful ingest, the backend broadcasts a small `{type: 'resource:updated', resource: 'trades', ...}` event over WebSocket. Open tabs listen and refetch only that resource from the local REST API (still sub-second, since it's a local DB read) — satisfying hard requirement 2 without the frontend ever polling on a timer, and without re-implementing BSE's slowness on the client side.

**6. Consistency under overlapping refreshes.** Because the sync engine is a single loop (not concurrent cron ticks stacking on top of each other), there's only ever one in-flight pull per resource at a time — no risk of two overlapping pulls racing to write the same table. Reads are never blocked by writes (SQLite WAL mode) and always see either the pre-sync or post-sync state, never a half-written one, since each ingest is wrapped in a single transaction.

## Explicit trade-offs (given the take-home time-box)

- Sync engine state (retry counts, job ids) is in-process, not persisted across a `portal-backend` restart — acceptable for a mock/demo; a production version would persist orchestrator state so a restart mid-retry doesn't lose backoff context.
- Trades are re-pulled in full each cycle rather than incrementally (e.g. "since last trade id") — fine at this data volume; see `scaling-100x.md` for how this changes at scale.
- The sync mutex (`syncLock.js`) is a single in-process flag, correct for the single Node process this runs as; at multi-instance scale it would need to move to a distributed lock (e.g. Postgres advisory lock, Redis `SETNX`) — see `scaling-100x.md`.

## Addendum: authentication, staging, and audit (see `README.md` → "Enterprise features" for full detail)

- **Auth**: JWT-based login (`POST /api/auth/login`), `requireAuth`/`requireRole` middleware. Every protected route derives identity from the verified token (`req.user`), never from a client-supplied `employeeId` query param — this closes the trust gap a query-param-based scheme would have.
- **Staging import**: pulls land in `clients_staging`/`trades_staging`, get validated as a whole batch, and only reach production via one atomic commit transaction — see `staging.js`. This is what makes the new BSE failure modes (`partial_response`, `corrupted_payload`) safe to inject: they're caught before production ever sees them.
- **Sync locking**: `syncLock.js` is a simple in-process mutex shared by the automatic loop and the manual trigger endpoint, so at most one sync cycle runs at a time (`HTTP 409` otherwise).
- **Audit trail**: `sync_runs` records every attempt (success or failed) with timing and row counts, queryable via `GET /api/sync/history`.

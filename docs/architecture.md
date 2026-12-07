# Architecture — Vexa Fintech Internal Operations Portal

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

    subgraph BACKEND["Part B backend (one Vercel Function)"]
        SE["Sync Engine\n(on demand,\nretry + backoff,\nidempotent upsert)"]
        DB[("Supabase Postgres\nread replica")]
        API["REST API\n(reads DB only)"]
    end

    subgraph FE["Part B frontend (React)"]
        V1["Clients / Trades /\nMy Clients / Employees /\nIncentives views"]
    end

    SE -- "start pull, poll status,\nfetch result on success" --> BC & BT & BS & BR
    SE -- "fetch (instant)" --> IE & IM
    SE -- "idempotent upsert" --> DB
    API -- "read-only queries" --> DB
    V1 -- "HTTP GET (page load)" --> API
    V1 -- "sync status: on open, focus,\nand when a pull is due" --> API
    API -- "tick (only if stale\nor in flight)" --> SE
```

## Reasoning

**The constraint that shapes everything:** BSE pulls take 5–10 minutes; the network kills any single HTTP call after 30 seconds; ~20% of pulls fail partway. That rules out "call BSE and wait" anywhere in the request path a user can trigger, and it rules out the frontend or backend ever making BSE part of a synchronous read.

**1. Two clocks, cleanly separated.** BSE's clock (minutes, unreliable) only exists inside the sync engine. The API and UI only read the portal's own Postgres tables, so a dead BSE just means the "as of" time stops advancing.

**2. BSE pulls as async jobs.** Start returns a job id, status is a cheap check, and the result is fetched once it succeeded. The mock encodes the job in its id, so any function instance can answer for it.

**3. On demand instead of a loop or a scheduler.** `tick()` runs only when a browser asks for sync status. It starts a cycle only if the data is older than `SYNC_MAX_AGE_MS` (or was triggered by hand), pulls clients and trades in parallel, does what is ready and returns. Job state lives in the database, so any instance can resume it. Failures back off exponentially up to 30s.

**4. Idempotent, atomic ingestion.** A batch is validated as a whole, then written by one `INSERT ... ON CONFLICT DO UPDATE` keyed on BSE's ids. Retries cannot duplicate rows and readers never see half a pull.

**5. Updates without a polling interval.** While a pull is in flight, the status response says when to check again (`nextCheckInMs`, from the job's expected finish). When nothing is in flight it is `null` and the browser stays quiet until the next page load, focus or navigation. Screens refetch only when rows actually changed (`last_changed_at`).

**6. One writer at a time.** A lease on `sync_control` stops two instances stepping the sync together, and expires if an instance dies.

## Market data

`services/bse-data-service` (FastAPI) wraps the unofficial `bse` package. The portal server calls it with an API key; the browser never sees the key. Data is fetched only when a screen asks and cached with a TTL, and concurrent requests share one BSE call. It supplies public market data only: the broker's clients and trades still come from the mock feed.

## Explicit trade-offs

- The first visitor after a quiet period sees the old data until the new pull lands.
- A tab left open and focused with no interaction does not notice that data has gone stale until it is used again.
- Trades are re-downloaded in full each cycle (only changed rows are written); see `scaling-100x.md`.

## Authentication and audit

- JWT login with `requireAuth`/`requireRole`; identity comes only from the verified token.
- `sync_runs` records every attempt with timing and row counts (`GET /api/sync/history`).

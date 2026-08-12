# Arham Fintech — Coding Assignment (Part A + Part B)

One repo, three services:

| Folder | What it is |
|---|---|
| `mock-bse-api/` | Part A — simulates the slow/unreliable BSE exchange feed + the fast/reliable internal-app feed |
| `portal-backend/` | Part B backend — ingestion orchestrator (pulls from BSE, retries on failure, upserts into its own DB) + REST API + WebSocket push |
| `portal-frontend/` | Part B frontend — React portal with the five required views |
| `docs/` | Architecture doc + 100x scaling note |

Live links (once deployed): see `docs/links.md`.

## Quick start (local)

Requires **Node 22.5+** (uses the built-in `node:sqlite` module — no native/C++ build tools needed, and it installs identically on macOS, Windows, and Linux). Check with `node -v`; if you're below 22.5, install the latest 22.x LTS first.

Commands below work the same in bash/zsh/PowerShell/cmd — env vars are set via `cross-env` inside the npm scripts, not typed inline, so there's nothing shell-specific to adjust.

### 1. Mock BSE API (Part A)

```bash
cd mock-bse-api
npm install
npm run seed      # seeds ~350 clients, ~5000 trades, 20 employees, mappings
npm run dev        # runs with a 15s pull delay (fast for local dev)
# npm start        # runs with the real 10-minute delay
```
Runs on `http://localhost:4001`. Env vars: see `.env.example` (`MOCK_PULL_DELAY_MS`, `MOCK_FAILURE_RATE`) — copy it to `.env` and adjust, or edit the `dev`/`start` scripts in `package.json` directly.

### 2. Portal backend (Part B backend)

```bash
cd portal-backend
npm install
npm run dev
```
Runs on `http://localhost:4000`, pointed at `mock-bse-api` on `:4001` with a matching 15s delay hint. On boot it starts syncing immediately (see `src/syncEngine.js`) and keeps a local SQLite copy (`portal.sqlite`) of everything the portal serves. Use `npm start` (no delay hint override) once you switch `mock-bse-api` to the real 10-minute delay.

### 3. Portal frontend (Part B frontend)

```bash
cd portal-frontend
npm install
npm run dev
```
Runs on `http://localhost:5173`. Configure `VITE_API_URL` / `VITE_WS_URL` in `.env` if the backend isn't on localhost.

### Trying it out

1. Open the portal — you'll land on a login screen. Log in as `EMP001` / `password123` (management) or `EMP004` / `password123` (a relationship manager). Every seeded employee gets the same default password; see **Authentication** below.
2. The **Dashboard** loads first: totals, sync health, and (management only) sync administration controls.
3. Watch the sync banner at the top — it shows each resource's status (`running` / `retrying` / `completed` / `failed`) and "as of" timestamp, including retry counts when the mock BSE injects a failure.
4. Once a sync cycle finishes, the **Trades** screen updates on its own — no refresh needed (pushed over WebSocket).
5. **My Clients** and **Incentives** are scoped to whoever is logged in — an RM sees only their own; management sees everyone's, with no way to see someone else's data by editing the URL.
6. Kill `mock-bse-api` entirely — the portal keeps serving the last synced data instantly; the sync banner shows `retrying`/`failed` but no screen breaks or blocks.
7. As management, open **Sync History** for a full audit trail of every sync attempt, and try **Trigger sync now** / **Pause automatic sync** on the Dashboard.

## Design notes

See `docs/architecture.md` for the one-pager (diagram + reasoning) and `docs/scaling-100x.md` for the 100x-data-volume note.

Key points, briefly:
- The portal **never** calls BSE synchronously on a page load. Every screen reads from `portal-backend`'s own SQLite replica, which is why loads are sub-second even when BSE is down.
- BSE pulls are modelled as **async jobs** (start → poll status → fetch result) because a real pull (5–10 min) can't fit inside one HTTP request (30s timeout).
- The sync orchestrator is a **self-chaining event loop, not a cron job** — the next pull starts the instant the previous one resolves (success or exhausted retries), rather than firing on a fixed clock regardless of state. See the comment block at the top of `portal-backend/src/syncEngine.js`.
- Retries are **idempotent**: every upsert keys off BSE's own stable IDs (`ON CONFLICT ... DO UPDATE`), so a retried/partial pull can never create duplicate rows.
- Live updates use a **WebSocket broadcast** from the backend the moment a sync cycle lands new data; the frontend refetches only the affected resource from its own fast local API — it never polls BSE or opens a socket to BSE directly.

## Enterprise features

### Authentication

`portal-backend/src/auth.js`. Employees log in with `POST /api/auth/login { employeeId, password }` and get back a signed JWT. Every protected route (everything under `/api/` except `/api/auth/login` and `/api/health`) requires `Authorization: Bearer <token>` — see `requireAuth` in `server.js`. **No endpoint accepts `employeeId` as a query parameter for authorization anymore**; `req.user.id`/`req.user.role`, derived from the verified token, is the only source of identity the server trusts.

Roles are `employee` (stored as `rm` — relationship manager — in the seed data) and `management`. `requireRole('management')` gates the sync-administration and sync-history endpoints. `/api/my-clients` and `/api/incentives` are scoped by role inside the handler itself (an RM's own incentive/clients only; management gets everyone's, or one employee's via `?employeeId=` — still just a management-only *filter*, not a way to impersonate another identity).

Credentials are auto-provisioned: the first time an employee is synced in from the internal-app feed, `ensureCredentials()` (in `syncEngine.js`) creates a `credentials` row with a bcrypt-hashed default password (`DEFAULT_EMPLOYEE_PASSWORD`, default `password123`). This is a demo auth story appropriate for a take-home, not a real user-management system — there's no signup/reset flow.

### Safe staging import (`portal-backend/src/staging.js`)

Every clients/trades pull now goes:

```
Mock BSE → staging table (clients_staging / trades_staging) → row-by-row validation → atomic commit → production table
```

Each pull's raw rows are written to a staging table first, tagged with a batch id (the BSE job id). Every row is validated (required fields present, correct types, `side` ∈ {BUY, SELL}, positive quantity/price, etc.) and the batch's received count is checked against BSE's own advertised `resultCount` (this is what catches a truncated "partial response"). If **any** row fails validation, or the count doesn't match, the whole batch is discarded — the staging rows are deleted and the production `clients`/`trades` tables are left completely untouched. Only when the entire batch is clean does it get copied into production, inside one transaction, followed by clearing the staging rows. Readers of `clients`/`trades` can never observe a partially-imported table.

### Sync locking (`portal-backend/src/syncLock.js`)

An in-process mutex ensures only one sync cycle (automatic or manual) runs at a time. `POST /api/sync/trigger` tries to acquire the lock; if another sync already holds it, it returns:
```
HTTP 409
{ "message": "A sync is already in progress." }
```
The background loop and the manual trigger share the same lock, so they can never race. Management can also `POST /api/sync/pause` / `POST /api/sync/resume` to stop/restart the automatic loop — useful for demonstrating the 409 behavior, since the automatic loop otherwise holds the lock almost continuously.

### Sync audit history (`portal-backend/src/syncHistory.js`, table `sync_runs`)

Every sync attempt (per resource, per cycle) is recorded with: id, start/end time, duration, status (`success`/`failed`), retry count, records processed/inserted/updated/failed, and failure reason. `GET /api/sync/history?page=&limit=&resource=` (management only) returns a paginated audit log; the frontend's **Sync History** tab renders it as a table, filterable by resource. A resource pull retries with backoff up to `MAX_SYNC_RETRIES` times before a cycle is marked `failed` rather than retried forever.

### Dashboard (`GET /api/dashboard`, frontend `Dashboard.jsx`)

Aggregates total clients/trades/employees/brokerage/incentives plus sync health (current status, last successful sync, retry count, last/average sync duration, rows imported/updated/failed, total retries). Auto-refreshes on any WebSocket `resource:updated` or `sync:status` event, with an 8s poll as a fallback.

### Pagination

`GET /api/clients`, `/api/trades`, `/api/employees`, and `/api/sync/history` all accept `?page=&limit=` and return `{ data, totalRecords, totalPages, currentPage }` (`portal-backend/src/pagination.js`). The frontend's `Pagination.jsx` component renders Prev/Next controls from that shape.

### Search & filtering

- Clients: `?q=` (matches name, id, or PAN), plus `?segment=`, `?city=`.
- Employees: `?q=` (matches name, id, or email), plus `?role=`.
- Trades: `?symbol=`, `?clientId=`, `?dateFrom=`, `?dateTo=`, plus a general `?q=` across symbol/client id/trade id.

### Failure simulation (`mock-bse-api`)

Beyond the original mid-pull failure, `mock-bse-api` can inject five distinct failure modes, chosen randomly (per `MOCK_FAILURE_RATE`) from `MOCK_FAILURE_MODES`:

| Mode | What happens |
|---|---|
| `mid_pull` | The job itself fails partway through (original behavior) |
| `timeout` | `GET /bse/pulls/:id/result` never responds until the caller's own client-side timeout fires |
| `http500` | `GET /bse/pulls/:id/result` returns `500` |
| `connection_drop` | The TCP socket is destroyed mid-response |
| `partial_response` | Fewer records are returned than the job's own `resultCount` promised — caught by staging's count check |
| `corrupted_payload` | Some records are missing required fields — caught by staging's row validation |

All configurable via env vars on `mock-bse-api` — see `.env.example`.

### Sync status & metrics

The sync banner (every screen) and the Dashboard both reflect five explicit states — `idle`, `running`, `retrying`, `failed`, `completed` — pushed live over the existing WebSocket (`{ type: 'sync:status', resource, status }`) whenever a resource's state changes, not just on a poll. Metrics (rows imported/updated/failed, retry count, average/last sync duration) are computed from `sync_runs` via `GET /api/sync/metrics` (also folded into `/api/dashboard`).

## New environment variables

**`portal-backend/.env`** (see `.env.example`):
- `JWT_SECRET` — signing secret for issued JWTs (set a real random value outside local dev)
- `JWT_EXPIRES_IN` — token lifetime (default `8h`)
- `DEFAULT_EMPLOYEE_PASSWORD` — auto-provisioned password for every synced employee (default `password123`)
- `MAX_SYNC_RETRIES` — retries per resource pull before a cycle is marked `failed` (default `6`)

**`mock-bse-api/.env`** (see `.env.example`):
- `MOCK_FAILURE_MODES` — comma-separated list of failure modes to draw from (default: all six)
- `MOCK_TIMEOUT_HANG_MS` — how long the `timeout` mode hangs before responding (default `20000`)

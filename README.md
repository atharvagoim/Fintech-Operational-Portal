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
2. Notice the sidebar is completely different per role — management gets nine tabs (Dashboard, Clients, Trades, Employees, Mappings, Incentives, Sync History, System Status, Profile), an RM gets five (Dashboard, My Clients, My Trades, My Incentives, Profile). Neither role can type/click their way to the other's tabs; those endpoints simply 403 server-side (see **Role-based navigation & authorization model**).
3. The **Dashboard** is where the two roles diverge most visibly: management gets company totals, sync health metrics, recent sync jobs, and admin controls; an RM gets only their own assigned clients, today's trades/brokerage, and their own incentive.
4. Watch the sync banner at the top (visible to both roles) — it shows each resource's status (`running` / `retrying` / `completed` / `failed`) and "as of" timestamp, including retry counts when the mock BSE injects a failure.
5. Once a sync cycle finishes, list screens (**Trades**, **My Trades**, **Clients**, **My Clients**, dashboards) update on their own — no refresh needed (pushed over WebSocket).
6. **My Clients**, **My Trades**, and **My Incentives** are scoped to whoever is logged in — an RM's own book only, enforced by the backend from the JWT, with no `employeeId` parameter the frontend could tamper with to see someone else's data.
7. Kill `mock-bse-api` entirely — the portal keeps serving the last synced data instantly; the sync banner shows `retrying`/`failed` but no screen breaks or blocks.
8. As management, open **Sync History** for a full audit trail of every sync attempt, **System Status** for live health of the DB/mock BSE/WebSocket/sync loop, and try **Trigger sync now** / **Pause automatic sync** on the Dashboard.

## Design notes

See `docs/architecture.md` for the one-pager (diagram + reasoning) and `docs/scaling-100x.md` for the 100x-data-volume note.

Key points, briefly:
- The portal **never** calls BSE synchronously on a page load. Every screen reads from `portal-backend`'s own SQLite replica, which is why loads are sub-second even when BSE is down.
- BSE pulls are modelled as **async jobs** (start → poll status → fetch result) because a real pull (5–10 min) can't fit inside one HTTP request (30s timeout).
- The sync orchestrator is a **self-chaining event loop, not a cron job** — the next pull starts the instant the previous one resolves (success or exhausted retries), rather than firing on a fixed clock regardless of state. See the comment block at the top of `portal-backend/src/syncEngine.js`.
- Retries are **idempotent**: every upsert keys off BSE's own stable IDs (`ON CONFLICT ... DO UPDATE`), so a retried/partial pull can never create duplicate rows.
- Live updates use a **WebSocket broadcast** from the backend the moment a sync cycle lands new data; the frontend refetches only the affected resource from its own fast local API — it never polls BSE or opens a socket to BSE directly.

## Enterprise features

### Role-based navigation & authorization model

The portal is built around two roles that get **completely different experiences**, modeled on how a real fintech internal ops portal separates Relationship Managers from Management — not a shared screen with some fields hidden.

| | Employee (Relationship Manager) | Management |
|---|---|---|
| Sidebar | Dashboard · My Clients · My Trades · My Incentives · Profile | Dashboard · Clients · Trades · Employees · Mappings · Incentives · Sync History · System Status · Profile |
| Dashboard | Personal: assigned clients, today's trades, own brokerage/incentive, recent trades/client activity, sync status | Company-wide: totals, today's brokerage, sync health, retry/rows metrics, recent sync jobs, admin actions |
| Data scope | Only their own mapped clients/trades/incentive — enforced by the backend, not the frontend | Everyone's clients/trades/employees/incentives |

`Sidebar.jsx` (`tabsForRole()`) renders only the tabs a role is allowed to see, and `App.jsx` renders `EmployeeDashboard`/`ManagementDashboard` (two entirely separate components, not one component with conditional fields) on login. This is a UX convenience only — **the frontend is not a security boundary**. Every route above is independently protected on the backend:

- Self-scoped routes (`/api/my-clients`, `/api/my-trades`, `/api/my-incentives`, `/api/profile`, `/api/dashboard`) are reachable by any authenticated role, but every query inside them filters by `req.user.id` pulled from the verified JWT — never from a client-supplied `employeeId`. Passing `?employeeId=EMP999` on `/api/my-trades` as a different employee has no effect; you still only get your own rows.
- Management-only routes (`/api/clients`, `/api/trades` company-wide, `/api/employees`, `/api/mappings`, `/api/incentives` company-wide, `/api/system`, `/api/sync/*`) are gated by `requireRole('management')` in `server.js` and return `403` for an employee token, full stop — there is no code path that lets an employee token reach these handlers, regardless of what the frontend does or doesn't render.
- `GET /api/dashboard` is one URL that returns two structurally different payloads depending on `req.user.role` (`getEmployeeDashboard` vs `getManagementDashboard` in `dashboard.js`) — an employee token can never pull the company-wide shape by hitting this endpoint.

If a role is somehow left on a tab it's no longer allowed to see (shouldn't happen outside dev tinkering), `App.jsx` has a guard effect that resets to `Dashboard` on mount/role-change; the backend 403 is what actually prevents data access either way.

### Authentication

`portal-backend/src/auth.js`. Employees log in with `POST /api/auth/login { employeeId, password }` and get back a signed JWT carrying `{ sub: employeeId, role, name }`. Every protected route (everything under `/api/` except `/api/auth/login` and `/api/health`) requires `Authorization: Bearer <token>` — see `requireAuth` in `server.js`. **No endpoint accepts `employeeId` as a query parameter for authorization anymore**; `req.user.id`/`req.user.role`, derived from the verified token, is the only source of identity the server trusts. Login redirects by role: `role === 'management'` lands on the Management Dashboard, everyone else lands on the Employee Dashboard — never the same dashboard for both.

Roles are `rm` (Relationship Manager, shown in the UI as "Employee") and `management`. See **Role-based navigation & authorization model** above for exactly which endpoints each role can reach.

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

### Dashboard (`GET /api/dashboard`, frontend `views/EmployeeDashboard.jsx` + `views/ManagementDashboard.jsx`)

Management sees company totals (clients/trades/employees/brokerage/incentives) plus sync health (current status, last successful sync, retry count, last/average sync duration, rows imported/updated/failed, recent sync jobs) and admin actions (trigger/pause/resume sync). Employees see only their own book: assigned client count, today's trades/brokerage, total brokerage generated, their incentive, recent trades, recent client activity, and sync status — no company-wide figure appears anywhere on that screen. Both auto-refresh on any WebSocket `resource:updated` or `sync:status` event, with an 8s poll as a fallback, and the employee dashboard also shows a transient "new data synced" banner when a push arrives.

### Pagination

`GET /api/clients`, `/api/trades`, `/api/employees`, `/api/my-trades`, and `/api/sync/history` all accept `?page=&limit=` and return `{ data, totalRecords, totalPages, currentPage }` (`portal-backend/src/pagination.js`). The frontend's `Pagination.jsx` component renders Prev/Next controls from that shape.

### Search & filtering

- Clients (management, `/api/clients`): `?q=` (matches name, id, or PAN), plus `?segment=`, `?city=`, `?employeeId=` (filter by assigned RM).
- Employees (management, `/api/employees`): `?q=` (matches name, id, or email), plus `?role=`. Each row is enriched with assigned client count, total brokerage/incentive, today's brokerage/trades, and last activity (`managementOverview.js`).
- Trades (management, `/api/trades`): `?symbol=`, `?clientId=`, `?employeeId=` (via the client→RM mapping), `?dateFrom=`, `?dateTo=`, plus a general `?q=` across symbol/client id/trade id.
- My Trades (employee, `/api/my-trades`): same shape as above but always scoped to the caller's own clients, plus `?sort=&dir=` against an explicit column allowlist (`myTrades.js`) to keep the sort param injection-safe.
- Incentives (management, `/api/incentives`): `?q=` across employee name/id; the frontend also offers clickable-header client-side sorting on top of that.
- Employee ↔ Client Mapping (management, `/api/mappings`): one call returns every RM's client list plus summary stats (total mappings, unmapped clients, avg clients/RM) — no separate search, it's a small enough dataset to browse directly.
- System Status (management, `/api/system`): live database/mock-BSE/WebSocket/sync-loop health, for diagnosing the underlying pipeline without touching a terminal.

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

## Testing (`portal-backend`)

The backend has an automated test suite covering authentication/authorization, the retry/backoff engine, the staging→validate→commit pipeline, duplicate-trade prevention, incentive calculations, the sync lock, partial-import rollback, every REST route, both dashboards, the WebSocket hub, and four full end-to-end sync scenarios. It does **not** touch `mock-bse-api` or `portal-frontend`.

### Framework

[Vitest](https://vitest.dev/) + [Supertest](https://github.com/ladjs/supertest) (HTTP endpoint assertions against the Express app in-process, no real port bound). Config: `portal-backend/vitest.config.js`.

### Folder structure

```
portal-backend/tests/
  helpers/        shared test infrastructure (see below)
  auth/           login, password hashing, requireAuth/requireRole middleware
  staging/        field validation, staging→commit, duplicate/UPSERT, partial-import rollback
  sync/           sync lock, sync history/metrics, retry & backoff logic
  incentives/     brokerage/incentive computation, determinism, edge cases
  dashboard/      management + employee dashboard aggregation and scoping
  websocket/      the real ws hub against a real (ephemeral) HTTP server + real ws client
  routes/         supertest coverage of every Express route (status codes, authz, pagination, filtering, sorting, response shape)
  integration/    four end-to-end scenarios chaining sync → DB → dashboard → WebSocket
```

`tests/helpers/` provides: `setupEnv.js` (a Vitest `setupFiles` entry, re-run fresh per test file — gives every test file its own isolated temp SQLite database via `PORTAL_DB_PATH`, plus test-safe `JWT_SECRET`/`MAX_SYNC_RETRIES`/etc., cleaned up in `afterAll`), `fixtures.js` (`resetDb()` and two seed helpers — `seedEmployees()` and `seedStandard()`, a deterministic dataset with documented expected brokerage/incentive totals), `authHelpers.js` (signs tokens for each seeded role), and `appHelper.js` (builds a fresh Express app per test file via `createApp()` from `src/app.js`, with zero side effects — no listening socket, no background sync loop — so supertest can exercise routes in isolation).

### Running tests

```bash
cd portal-backend
npm install        # installs vitest/supertest alongside the existing deps
npm test            # run the full suite once
npm run test:watch  # re-run on file changes
```

### Coverage

```bash
npm run test:coverage
```

Generates a terminal summary plus an HTML report at `portal-backend/coverage/index.html` (also `lcov.info` for CI tooling). Thresholds are enforced in `vitest.config.js` (80% lines/statements/functions, 70% branches) — the run fails if the suite drops below them. `src/bseClient.js` (the thin HTTP client for the *real* mock-BSE service) reports low coverage by design: every test mocks it out via `vi.mock()` so no test ever makes a real network call; its correctness is instead exercised manually against a running `mock-bse-api`.

### Mocking strategy

- `src/bseClient.js` is mocked with `vi.mock()` in every test that exercises the sync engine — no test ever makes a real network call, so the suite is deterministic and fast regardless of network conditions.
- Exponential backoff (up to 30s per retry) is fast-forwarded with `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync()` rather than waited out in real time.
- The WebSocket hub tests (`tests/websocket/wsHub.test.js`) and the sync-flow integration test deliberately do **not** mock `ws` or the HTTP server — they run a real ephemeral (port-0) server and a real `ws` client, since the hub's entire job is correctly wiring real sockets together.
- Each test file gets its own temporary SQLite database (via `PORTAL_DB_PATH`, generated fresh per file by `setupEnv.js`), so tests never leak data across files and can run with Vitest's default per-file isolation.

### Integration testing

`tests/integration/syncFlow.integration.test.js` chains multiple subsystems together the way a real sync actually plays out, covering: (1) a successful sync landing in the DB, updating the dashboard, and broadcasting live over WebSocket to a connected client; (2) a transient BSE failure that retries and then succeeds, with the dashboard eventually reflecting the synced data; (3) a batch that fails staging validation being fully rolled back, with previously-synced data left completely untouched; (4) two concurrent sync triggers, where only one acquires the lock and the other is rejected.



**`portal-backend/.env`** (see `.env.example`):
- `JWT_SECRET` — signing secret for issued JWTs (set a real random value outside local dev)
- `JWT_EXPIRES_IN` — token lifetime (default `8h`)
- `DEFAULT_EMPLOYEE_PASSWORD` — auto-provisioned password for every synced employee (default `password123`)
- `MAX_SYNC_RETRIES` — retries per resource pull before a cycle is marked `failed` (default `6`)

**`mock-bse-api/.env`** (see `.env.example`):
- `MOCK_FAILURE_MODES` — comma-separated list of failure modes to draw from (default: all six)
- `MOCK_TIMEOUT_HANG_MS` — how long the `timeout` mode hangs before responding (default `20000`)

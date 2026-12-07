# Vexa Fintech — Coding Assignment (Part A + Part B)

An npm-workspaces monorepo that deploys as **one Vercel project**, with Supabase (Postgres) for data.

| Path | What it is |
|---|---|
| `apps/web/` | React portal (Vite), served as static files |
| `apps/api/` | REST API + sync engine |
| `apps/mock-bse/` | Part A: the slow/unreliable BSE feed and the fast internal-app feed, mounted at `/api/mock-bse` |
| `services/bse-data-service/` | Python (FastAPI) service for live BSE market data ([its README](services/bse-data-service/README.md)) |
| `api/` | Vercel Functions: `index.js` (API + mock feed) and `bse.py` (market data) |
| `docs/` | Architecture, deployment, 100x scaling note |

Deploying: see [docs/deploy.md](docs/deploy.md).

## Quick start (local)

Requires **Node 22.12+**.

```bash
npm install
cp .env.example .env   # skip if you already have a .env
npm run dev
```

For the **Market** tab, also start the Python service in a second terminal (Python 3.11+):

```bash
pip install -r services/bse-data-service/requirements.txt
npm run dev:bse
```

Open `http://localhost:5173`. The API runs on `:4000` and Vite proxies `/api` to it. With `DATABASE_URL` empty the API uses an in-memory Postgres (PGlite), so no account is needed; data resets on restart. Set `DATABASE_URL` to use Supabase.

### Trying it out

1. On the login screen, click a demo account: **Management** (`EMP001`) or **Relationship Manager** (`EMP004`). Both use the password `password123`.
2. The sidebar differs per role. Management endpoints return 403 to an employee token.
3. Watch the sync banner: each resource shows `running` / `retrying` / `completed` / `failed`, an "as of" time and retry counts.
4. Open screens refresh on their own when a pull lands.
5. As management, use **Sync History**, **System Status**, and trigger / pause / resume on the Dashboard.

## Design notes

See [docs/architecture.md](docs/architecture.md).

- Page loads never call BSE. Every screen reads from the portal's own Postgres tables.
- BSE pulls are **async jobs** (start, poll, fetch result) because a 5-10 minute pull cannot fit in one request.
- **No cron job and no loop.** A sync starts only when someone is using the portal and the data is older than `SYNC_MAX_AGE_MS` (15 minutes), or on **Trigger sync now**. Clients and trades are pulled in parallel, and only changed rows are written.
- With nobody using the portal, data stays as of the last sync until the next visit.
- Retries are idempotent: upserts key off BSE's stable ids.
- The browser has no polling interval. While a pull is in flight the server says when to check again; otherwise it sends nothing.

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
- Management-only routes (`/api/clients`, `/api/trades` company-wide, `/api/employees`, `/api/mappings`, `/api/incentives` company-wide, `/api/system`, `/api/sync/*`) are gated by `requireRole('management')` in `app.js` and return `403` for an employee token, full stop — there is no code path that lets an employee token reach these handlers, regardless of what the frontend does or doesn't render.
- `GET /api/dashboard` is one URL that returns two structurally different payloads depending on `req.user.role` (`getEmployeeDashboard` vs `getManagementDashboard` in `dashboard.js`) — an employee token can never pull the company-wide shape by hitting this endpoint.

If a role is somehow left on a tab it's no longer allowed to see (shouldn't happen outside dev tinkering), `App.jsx` has a guard effect that resets to `Dashboard` on mount/role-change; the backend 403 is what actually prevents data access either way.

### Authentication

`apps/api/src/auth.js`. Employees log in with `POST /api/auth/login { employeeId, password }` and get back a signed JWT carrying `{ sub: employeeId, role, name }`. Every protected route (everything under `/api/` except `/api/auth/login` and `/api/health`) requires `Authorization: Bearer <token>` — see `requireAuth` in `app.js`. **No endpoint accepts `employeeId` as a query parameter for authorization anymore**; `req.user.id`/`req.user.role`, derived from the verified token, is the only source of identity the server trusts. Login redirects by role: `role === 'management'` lands on the Management Dashboard, everyone else lands on the Employee Dashboard — never the same dashboard for both.

Roles are `rm` (Relationship Manager, shown in the UI as "Employee") and `management`. See **Role-based navigation & authorization model** above for exactly which endpoints each role can reach.

Credentials are auto-provisioned: the first time an employee is synced in from the internal-app feed, `ensureCredentials()` (in `syncEngine.js`) creates a `credentials` row with a bcrypt-hashed default password (`DEFAULT_EMPLOYEE_PASSWORD`, default `password123`). This is a demo auth story appropriate for a take-home, not a real user-management system — there's no signup/reset flow.

### Safe import (`apps/api/src/staging.js`)

The whole batch is validated first (required fields, types, `side` in BUY/SELL, positive quantity and price, and received count equal to BSE's `resultCount`). Only a fully valid batch is written, as a single `INSERT ... ON CONFLICT` statement, which is atomic. A rejected batch never touches the tables.

### Sync locking

A lease on the `sync_control` row lets only one function instance work on the sync at a time, and an abandoned lease expires. `POST /api/sync/trigger` returns `409 { "message": "A sync is already in progress." }` while a cycle is running. `POST /api/sync/pause` stops stale data from starting a cycle; one already running finishes.

### Sync audit history (`apps/api/src/syncHistory.js`, table `sync_runs`)

Every sync attempt (per resource, per cycle) is recorded with: id, start/end time, duration, status (`success`/`failed`), retry count, records processed/inserted/updated/failed, and failure reason. `GET /api/sync/history?page=&limit=&resource=` (management only) returns a paginated audit log; the frontend's **Sync History** tab renders it as a table, filterable by resource. A resource pull retries with backoff up to `MAX_SYNC_RETRIES` times before a cycle is marked `failed` rather than retried forever.

### Dashboard (`GET /api/dashboard`, frontend `views/EmployeeDashboard.jsx` + `views/ManagementDashboard.jsx`)

Management sees company totals (clients/trades/employees/brokerage/incentives) plus sync health (current status, last successful sync, retry count, last/average sync duration, rows imported/updated/failed, recent sync jobs) and admin actions (trigger/pause/resume sync). Employees see only their own book: assigned client count, today's trades/brokerage, total brokerage generated, their incentive, recent trades, recent client activity, and sync status — no company-wide figure appears anywhere on that screen. Both refresh when a sync changes data, and the employee dashboard shows a transient "new data synced" banner.

### Pagination

`GET /api/clients`, `/api/trades`, `/api/employees`, `/api/my-trades`, and `/api/sync/history` all accept `?page=&limit=` and return `{ data, totalRecords, totalPages, currentPage }` (`apps/api/src/pagination.js`). The frontend's `Pagination.jsx` component renders Prev/Next controls from that shape.

### Search & filtering

- Clients (management, `/api/clients`): `?q=` (matches name, id, or PAN), plus `?segment=`, `?city=`, `?employeeId=` (filter by assigned RM).
- Employees (management, `/api/employees`): `?q=` (matches name, id, or email), plus `?role=`. Each row is enriched with assigned client count, total brokerage/incentive, today's brokerage/trades, and last activity (`managementOverview.js`).
- Trades (management, `/api/trades`): `?symbol=`, `?clientId=`, `?employeeId=` (via the client→RM mapping), `?dateFrom=`, `?dateTo=`, plus a general `?q=` across symbol/client id/trade id.
- My Trades (employee, `/api/my-trades`): same shape as above but always scoped to the caller's own clients, plus `?sort=&dir=` against an explicit column allowlist (`myTrades.js`) to keep the sort param injection-safe.
- Incentives (management, `/api/incentives`): `?q=` across employee name/id; the frontend also offers clickable-header client-side sorting on top of that.
- Employee ↔ Client Mapping (management, `/api/mappings`): one call returns every RM's client list plus summary stats (total mappings, unmapped clients, avg clients/RM) — no separate search, it's a small enough dataset to browse directly.
- System Status (management, `/api/system`): live database/mock-BSE/sync health, for diagnosing the underlying pipeline without touching a terminal.

### Failure simulation (`apps/mock-bse`)

Beyond the original mid-pull failure, the mock can inject five distinct failure modes, chosen randomly (per `MOCK_FAILURE_RATE`) from `MOCK_FAILURE_MODES`:

| Mode | What happens |
|---|---|
| `mid_pull` | The job itself fails partway through (original behavior) |
| `timeout` | `GET /bse/pulls/:id/result` never responds until the caller's own client-side timeout fires |
| `http500` | `GET /bse/pulls/:id/result` returns `500` |
| `connection_drop` | The TCP socket is destroyed mid-response (a 502 on Vercel, which owns the socket) |
| `partial_response` | Fewer records are returned than the job's own `resultCount` promised — caught by staging's count check |
| `corrupted_payload` | Some records are missing required fields — caught by staging's row validation |

All configurable via env vars, see `.env.example`.

### Sync status & metrics

The sync banner (every screen) and the Dashboard both reflect five explicit states — `idle`, `running`, `retrying`, `failed`, `completed` — picked up at the browser's next check. Metrics (rows imported/updated/failed, retry count, average/last sync duration) are computed from `sync_runs` via `GET /api/sync/metrics` (also folded into `/api/dashboard`).

## Testing

```bash
npm test
npm run test:coverage -w @portal/api
```

Vitest and Supertest, run against an in-memory Postgres (one per test file), so no database or network is needed. `tests/integration/` runs the sync engine against the real mock BSE over HTTP; `tests/sync/` mocks it to exercise retries, resuming, the lease and pause. Coverage thresholds are set in `apps/api/vitest.config.js`.

On Windows, run tests from a terminal whose path starts with an uppercase drive letter (`C:\...`). With `c:\...`, Vitest fails every file with "failed to find the runner".

## Environment variables

All variables are documented in [.env.example](.env.example).

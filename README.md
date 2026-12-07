# Fintech Operations Portal

An internal operations portal for a brokerage that stays fast when its upstream exchange feed is slow or down. It syncs clients and trades in the background from a mock BSE API, serves every screen from its own local database, and pushes updates to the browser over WebSocket.

## The problem

| Upstream constraint | How the portal handles it |
|---|---|
| A BSE pull takes 5–10 minutes | Pulls run as async jobs: start, poll status, fetch result |
| A single HTTP request is cut off at 30 seconds | No request ever waits for a pull to finish |
| About 20% of pulls fail | Retries with exponential backoff, plus batch validation |
| Users need pages to load quickly | Screens read only from a local SQLite replica |

## Features

**Two role-based workspaces**

| Relationship Manager | Management |
|---|---|
| Dashboard, My Clients, My Trades, My Incentives, Profile | Dashboard, Clients, Trades, Employees, Mappings, Incentives, Sync History, System Status, Profile |

- JWT login with bcrypt-hashed passwords
- Management routes are enforced server-side with role checks
- Personal data is scoped by the identity in the token, not by request parameters
- Search, filtering and pagination on record screens
- Trigger, pause and resume sync from the management dashboard

**Reliable ingestion**

- **Staging import:** each clients or trades batch is validated before one atomic commit. A bad or truncated batch never reaches the live tables.
- **Idempotent upserts:** retries do not create duplicate rows.
- **Sync lock:** only one sync cycle runs at a time; a second manual trigger gets `409`.
- **Audit trail:** every sync attempt is recorded with duration, retries, row counts and failure reason.
- **Failure simulation:** the mock API injects mid-pull failures, timeouts, HTTP 500s, dropped connections, partial responses and corrupted payloads.

## Architecture

```mermaid
flowchart LR
    BSE["Mock BSE API<br/>slow and unreliable"]
    INT["Internal app API<br/>employees and mappings"]
    SYNC["Sync engine<br/>retry and backoff"]
    DB[("SQLite replica")]
    API["REST API"]
    WS["WebSocket hub"]
    UI["React portal"]

    BSE --> SYNC
    INT --> SYNC
    SYNC -->|validate and commit| DB
    SYNC --> WS
    DB --> API
    API --> UI
    WS -->|update events| UI
```

The sync engine is a self-chaining loop, not a cron job: the next cycle starts when the previous one finishes.

More detail: [architecture](docs/architecture.md) · [scaling to 100x](docs/scaling-100x.md) · [deployment](docs/deploy.md)

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React 19, Vite |
| Backend | Node.js, Express, `ws`, JWT, bcryptjs |
| Database | SQLite through the built-in `node:sqlite` module |
| Testing | Vitest, Supertest |

## Getting started

Requires **Node.js 22.5 or newer**. Run each service in its own terminal.

**1. Mock BSE API** (`http://localhost:4001`)

```bash
cd mock-bse-api
npm install
npm run seed   # 20 employees, 350 clients, about 5,000 trades
npm run dev    # 15-second pull delay
```

**2. Backend** (`http://localhost:4000`)

```bash
cd portal-backend
npm install
npm run dev
```

**3. Frontend** (`http://localhost:5173`)

```bash
cd portal-frontend
npm install
npm run dev
```

### Demo logins

| Role | Employee ID | Password |
|---|---|---|
| Management | `EMP001` | `password123` |
| Relationship Manager | `EMP004` | `password123` |

These are local demo credentials. Data appears once the first sync cycle completes.

If you re-run `npm run seed`, delete `portal-backend/portal.sqlite*` and restart the backend. New trade IDs are generated each time, so old trades would otherwise remain.

## Configuration

The backend and mock API read variables from the process environment. They do not load `.env` files automatically. Set variables in your shell or host, or run for example `node --env-file=.env src/server.js`.

| Service | Variable | Default | Purpose |
|---|---|---|---|
| Backend | `PORT` | `4000` | Server port |
| Backend | `BSE_API_URL` | `http://localhost:4001` | Upstream API |
| Backend | `JWT_SECRET` | insecure dev value | Token signing key. **Set this in production** |
| Backend | `JWT_EXPIRES_IN` | `8h` | Token lifetime |
| Backend | `DEFAULT_EMPLOYEE_PASSWORD` | `password123` | Password given to newly synced employees |
| Backend | `MAX_SYNC_RETRIES` | `6` | Retries per pull |
| Backend | `MOCK_PULL_DELAY_HINT_MS` | `600000` | Sets the status polling interval |
| Mock API | `PORT` | `4001` | Server port |
| Mock API | `MOCK_PULL_DELAY_MS` | `600000` | Duration of a pull |
| Mock API | `MOCK_FAILURE_RATE` | `0.2` | Share of pulls that fail |
| Mock API | `MOCK_FAILURE_MODES` | all six | Failure types to simulate |
| Mock API | `MOCK_TIMEOUT_HANG_MS` | `20000` | Hang time for the timeout mode |
| Frontend | `VITE_API_URL` | `http://localhost:4000` | Backend URL |
| Frontend | `VITE_WS_URL` | `ws://localhost:4000/ws` | WebSocket URL |

## Testing

```bash
cd portal-backend
npm test
npm run test:coverage
```

204 tests across 16 files, with 92% line coverage and 85% branch coverage on the backend. The frontend and mock API have no automated tests.

## Project structure

```
mock-bse-api/      Simulated exchange and internal-app APIs
portal-backend/    Sync engine, REST API, WebSocket hub, tests
portal-frontend/   React portal
docs/              Architecture, scaling and deployment notes
```

## Known limitations

- Retry state and the sync lock live in memory, so the backend runs as a single instance.
- Clients and trades are pulled in full on every cycle.
- Records and client mappings removed upstream are not deleted locally.
- The WebSocket channel is unauthenticated. It sends sync status and update events, not records.
- There is no password change or reset flow.

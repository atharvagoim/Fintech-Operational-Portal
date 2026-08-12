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

1. Open the portal. The **Clients** tab should render instantly (data comes from `portal-backend`'s local DB, not live BSE).
2. Watch the sync banner at the top — it shows each resource's status (`idle` / `pulling` / `retrying`) and "as of" timestamp, including retry counts when the mock BSE injects a mid-pull failure.
3. Once a sync cycle finishes, the **Trades** screen updates on its own — no refresh needed (pushed over WebSocket).
4. Pick an employee from "Viewing as" to see **My Clients** (only their mapped clients) and **Incentives** (their own number if an RM, everyone's if management).
5. Kill `mock-bse-api` entirely — the portal keeps serving the last synced data instantly; the sync banner shows `retrying`/`error` but no screen breaks or blocks.

## Design notes

See `docs/architecture.md` for the one-pager (diagram + reasoning) and `docs/scaling-100x.md` for the 100x-data-volume note.

Key points, briefly:
- The portal **never** calls BSE synchronously on a page load. Every screen reads from `portal-backend`'s own SQLite replica, which is why loads are sub-second even when BSE is down.
- BSE pulls are modelled as **async jobs** (start → poll status → fetch result) because a real pull (5–10 min) can't fit inside one HTTP request (30s timeout).
- The sync orchestrator is a **self-chaining event loop, not a cron job** — the next pull starts the instant the previous one resolves (success or exhausted retries), rather than firing on a fixed clock regardless of state. See the comment block at the top of `portal-backend/src/syncEngine.js`.
- Retries are **idempotent**: every upsert keys off BSE's own stable IDs (`ON CONFLICT ... DO UPDATE`), so a retried/partial pull can never create duplicate rows.
- Live updates use a **WebSocket broadcast** from the backend the moment a sync cycle lands new data; the frontend refetches only the affected resource from its own fast local API — it never polls BSE or opens a socket to BSE directly.

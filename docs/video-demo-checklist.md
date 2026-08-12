# Video walkthrough checklist

The letter requires a video demo — record your own screen with narration (Loom / OBS / QuickTime all work). Suggested flow, ~6-10 minutes:

1. **Scenario recap (30s).** Two data sources: slow/unreliable BSE (clients + trades), fast/reliable internal app (employees + mappings).
2. **Part A tour (1-2 min).** Show `mock-bse-api` running. Hit `POST /bse/pulls/clients`, show it returns instantly with a job id, then poll `GET /bse/pulls/:id` a few times showing `pending → running → succeeded` (or a `failed` if you catch one — mention the ~20% injected failure). Show `GET /internal/employees` returning instantly with no job/poll needed.
3. **Part B architecture (1-2 min).** Walk through `docs/architecture.md`'s diagram: sync engine pulls from BSE async, upserts idempotently into local SQLite, portal API/UI only ever reads that local copy, WebSocket pushes updates out.
4. **Live portal demo (2-3 min).**
   - Open the portal, show a screen loading instantly, point out the sync status banner ("as of ...").
   - Kill/stop the mock BSE API process, refresh a screen — show it still loads instantly with the last-synced data and the banner shows `error`/`retrying`.
   - Restart mock BSE API — show the banner recovering and, once a pull lands, the open screen updating **without you refreshing the page**.
   - Switch "Viewing as" between an RM and a management employee — show My Clients and Incentives scoping correctly.
5. **Failure/retry proof (1 min).** Either point at a `retrying` badge with a nonzero retry count captured live, or open the browser/devtools network or backend logs briefly to show a `failed` job followed by a fresh pull — then confirm in the Clients/Trades screens that counts are correct (no duplicates) after several retries.
6. **Wrap-up (30s).** Mention the 100x note and any trade-offs you'd revisit with more time.

Keep the actual submitted deployment's `MOCK_PULL_DELAY_MS` at 600000 (10 min) per the brief; it's fine to demo with a shorter delay locally as long as you say so on camera — the mechanism (poll/retry/idempotent-upsert/push) is identical either way.

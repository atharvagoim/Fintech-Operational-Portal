# bse-data-service

A small FastAPI service that exposes BSE (Bombay Stock Exchange) data as JSON, wrapping the unofficial [`bse`](https://bennythadikaran.github.io/BseIndiaApi/usage.html) package.

> **Warning:** this uses unofficial BSE endpoints. They can change, break or rate-limit you at any time. The data is for your own use and **not for redistribution**.

## Setup

Python 3.11+.

```bash
cd services/bse-data-service
python -m venv .venv
.venv\Scripts\activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # set SERVICE_API_KEY
uvicorn app.main:app --reload
pytest                          # the bse package is mocked, no network needed
```

Inside this monorepo the service also reads the root `.env` if this folder has none.

Docker:

```bash
docker build -t bse-data-service .
docker run -p 8000:8000 -e SERVICE_API_KEY=your-key bse-data-service
```

## Endpoints

Everything except `/health` needs `X-API-Key`. Set it once for the examples:

```bash
KEY=your-key
curl http://localhost:8000/health
curl -H "X-API-Key: $KEY" http://localhost:8000/quote/HDFCBANK
curl -H "X-API-Key: $KEY" http://localhost:8000/history/HDFCBANK
curl -H "X-API-Key: $KEY" "http://localhost:8000/index/SENSEX/history?from=2026-11-01&to=2026-11-30&period=D"
curl -H "X-API-Key: $KEY" http://localhost:8000/indices
curl -H "X-API-Key: $KEY" "http://localhost:8000/announcements/HDFCBANK?page=1"
curl -H "X-API-Key: $KEY" "http://localhost:8000/movers?type=losers&by=index&name=BSE%20100&pct_change=all"
```

Interactive docs: `http://localhost:8000/docs`.

| Status | Meaning |
|---|---|
| 401 | Missing or wrong API key |
| 404 | Unknown symbol or index |
| 422 | Bad date or parameter |
| 429 | Rate limit hit (see `Retry-After`) |
| 502 | BSE failed or changed its response |
| 503 | `SERVICE_API_KEY` is not set on the server |

### Notes on the data

- `close` in `/quote` is the **last traded price**; BSE sends no separate close. `prev_close` is also returned.
- `/announcements` covers the last 365 days (`ANNOUNCEMENTS_LOOKBACK_DAYS`). The package's own default is today only.
- `/index/{name}/history` accepts the code or the display name from `/indices`.
- `/movers?by=index` defaults to `BSE SENSEX`; the package's own default name returns nothing.

## Calling it from Node.js

```js
const BASE = process.env.BSE_SERVICE_URL ?? 'http://localhost:8000';

async function bse(path) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'X-API-Key': process.env.SERVICE_API_KEY },
    signal: AbortSignal.timeout(25_000),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(body.detail)}`);
  return body;
}

const quote = await bse('/quote/HDFCBANK');
console.log(quote.symbol, quote.close);
```

Keep the key on your server. Never ship it to a browser.

## How it stays efficient

- Nothing runs on a schedule. BSE is called only when a request needs data that is not cached.
- Concurrent requests for the same data share one BSE call.
- Symbol-to-code lookups (including unknown symbols) are cached for a day.
- Responses carry `Cache-Control: private, max-age=...` and `X-Cache: hit|miss`.

The cache and rate limit are in memory, so each process (or serverless instance) has its own. The rate limit is per caller IP: if one backend calls this on behalf of many users, they share the limit.

## On Vercel

In this monorepo it runs as the Python function `api/bse.py`, under `/api/bse/...` (for example `/api/bse/health`).

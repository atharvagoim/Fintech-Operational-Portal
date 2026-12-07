// Signed-in users reach services/bse-data-service through here, so its API key
// never leaves the server. Nothing is fetched until a screen asks for it.
import { Router } from 'express';

const TIMEOUT_MS = 25_000;
const SYMBOL = /^[A-Za-z0-9&-]{1,20}$/;

function baseUrl() {
  if (process.env.BSE_SERVICE_URL) return process.env.BSE_SERVICE_URL.replace(/\/$/, '');
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}/api/bse` : 'http://127.0.0.1:8000';
}

async function forward(req, res, path) {
  const search = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  let upstream;
  let body;
  try {
    upstream = await fetch(`${baseUrl()}${path}${search}`, {
      headers: { 'X-API-Key': process.env.SERVICE_API_KEY || '' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await upstream.json();
  } catch (err) {
    console.error('[market]', String(err));
    return res.status(502).json({ error: 'MARKET_UNAVAILABLE', message: 'The market data service is not reachable.' });
  }

  // A key mismatch is our misconfiguration, not the user's session expiring.
  if (upstream.status === 401 || upstream.status === 503) {
    return res.status(502).json({ error: 'MARKET_MISCONFIGURED', message: 'The market data service is not configured (check SERVICE_API_KEY).' });
  }
  if (!upstream.ok) {
    const message = typeof body.detail === 'string' ? body.detail : 'Invalid market data request.';
    return res.status(upstream.status).json({ error: 'MARKET_ERROR', message });
  }
  // Lets the browser reuse the answer for as long as the service will.
  const cacheControl = upstream.headers.get('cache-control');
  if (cacheControl) res.set('Cache-Control', cacheControl);
  return res.json(body);
}

export function marketRouter() {
  const router = Router();

  for (const resource of ['quote', 'history', 'announcements']) {
    router.get(`/${resource}/:symbol`, (req, res, next) => {
      const { symbol } = req.params;
      if (!SYMBOL.test(symbol)) return res.status(422).json({ error: 'MARKET_ERROR', message: 'Invalid symbol.' });
      return forward(req, res, `/${resource}/${encodeURIComponent(symbol)}`).catch(next);
    });
  }
  router.get('/movers', (req, res, next) => forward(req, res, '/movers').catch(next));
  router.get('/indices', (req, res, next) => forward(req, res, '/indices').catch(next));
  router.get('/index/:name/history', (req, res, next) =>
    forward(req, res, `/index/${encodeURIComponent(req.params.name)}/history`).catch(next));

  return router;
}

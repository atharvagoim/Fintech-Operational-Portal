import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { buildApp } from '../helpers/appHelper.js';
import { rm1Token, authHeader } from '../helpers/authHelpers.js';

const app = buildApp();
const get = (path) => request(app).get(path).set(authHeader(rm1Token()));
const reply = (status, body, headers) => new Response(JSON.stringify(body), { status, headers });

beforeEach(() => {
  process.env.BSE_SERVICE_URL = 'http://bse.test';
  process.env.SERVICE_API_KEY = 'service-key';
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, { symbol: 'TCS' }, { 'cache-control': 'private, max-age=42' })));
});
afterEach(() => vi.unstubAllGlobals());

describe('/api/market proxy', () => {
  it('requires a portal login', async () => {
    expect((await request(app).get('/api/market/quote/TCS')).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('adds the service key server-side and passes the cache lifetime on', async () => {
    const res = await get('/api/market/quote/TCS');
    expect(res.body).toEqual({ symbol: 'TCS' });
    expect(res.headers['cache-control']).toBe('private, max-age=42');
    expect(fetch).toHaveBeenCalledWith('http://bse.test/quote/TCS', expect.objectContaining({ headers: { 'X-API-Key': 'service-key' } }));
  });

  it('forwards the query string and encodes index names', async () => {
    await get('/api/market/index/BSE%20SENSEX/history?from=2026-01-01&to=2026-01-02');
    expect(fetch.mock.calls[0][0]).toBe('http://bse.test/index/BSE%20SENSEX/history?from=2026-01-01&to=2026-01-02');
  });

  it('rejects an odd symbol without calling the service', async () => {
    expect((await get('/api/market/quote/..%2Fhealth')).status).toBe(422);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('passes through "unknown symbol"', async () => {
    fetch.mockResolvedValue(reply(404, { detail: 'Unknown BSE symbol: NOPE' }));
    const res = await get('/api/market/quote/NOPE');
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Unknown BSE symbol: NOPE');
  });

  it('never turns a service key problem into a portal logout', async () => {
    fetch.mockResolvedValue(reply(401, { detail: 'Missing or invalid X-API-Key header' }));
    expect((await get('/api/market/movers')).status).toBe(502);
  });

  it('502s when the service is down', async () => {
    fetch.mockRejectedValue(new Error('ECONNREFUSED'));
    expect((await get('/api/market/indices')).status).toBe(502);
  });
});

// Express app for the mock feed. Mounted at /api/mock-bse by apps/api.
import express from 'express';
import cors from 'cors';
import { getDataset } from './data.js';
import { startPull, getJob, getConfig } from './jobs.js';

function resultRows(job) {
  const { clients, trades } = getDataset();
  if (job.type === 'clients') return clients;
  const { clientId, dateFrom, dateTo } = job.params;
  return trades.filter((t) => (!clientId || t.client_id === clientId)
    && (!dateFrom || t.trade_date >= dateFrom)
    && (!dateTo || t.trade_date <= dateTo));
}

const withCount = (job) => (job.status === 'succeeded' ? { ...job, resultCount: resultRows(job).length } : job);

export function createMockBseApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/health', (req, res) => {
    const config = getConfig();
    res.json({ ok: true, defaultPullDelayMs: config.DEFAULT_DELAY_MS, failureRate: config.FAILURE_RATE, failureModes: config.FAILURE_MODES });
  });

  // ---- BSE Exchange API (slow, unreliable): async pull pattern ----
  app.post('/bse/pulls/clients', (req, res) => {
    res.status(202).json(withCount(startPull('clients', {}, { delayMs: req.query.delayMs })));
  });

  app.post('/bse/pulls/trades', (req, res) => {
    const { clientId, dateFrom, dateTo } = req.body || {};
    res.status(202).json(withCount(startPull('trades', { clientId, dateFrom, dateTo }, { delayMs: req.query.delayMs })));
  });

  app.get('/bse/pulls/:id', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'NOT_FOUND' });
    res.json(withCount(job));
  });

  // The "response layer" failure modes play out here (mid_pull already played
  // out in the job's own lifecycle):
  //   timeout           - hangs past the caller's client-side timeout
  //   http500           - a 500 with no usable body
  //   connection_drop   - socket destroyed (a 502 on Vercel, which owns the socket)
  //   partial_response  - fewer records than resultCount promised
  //   corrupted_payload - some records are missing fields
  app.get('/bse/pulls/:id/result', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'NOT_FOUND' });
    if (job.status !== 'succeeded') return res.status(409).json({ error: 'NOT_READY', status: job.status });

    const mode = job.failureMode;

    if (mode === 'timeout') {
      const timer = setTimeout(() => {
        if (!res.writableEnded) res.json({ data: resultRows(job) });
      }, Number(process.env.MOCK_TIMEOUT_HANG_MS || 20000));
      res.on('close', () => clearTimeout(timer));
      return;
    }

    if (mode === 'http500') {
      return res.status(500).json({ error: 'BSE_INTERNAL_ERROR', message: 'Internal error at the exchange gateway' });
    }

    if (mode === 'connection_drop') {
      if (process.env.VERCEL) return res.status(502).json({ error: 'BSE_CONNECTION_DROPPED' });
      res.socket.destroy();
      return;
    }

    const data = resultRows(job);

    if (mode === 'partial_response') {
      return res.json({ data: data.slice(0, Math.floor(data.length * (0.3 + Math.random() * 0.4))) });
    }

    if (mode === 'corrupted_payload') {
      return res.json({
        data: data.map((row, i) => {
          if (i % 7 !== 0) return row;
          const bad = { ...row };
          delete bad.id;
          return bad;
        }),
      });
    }

    return res.json({ data });
  });

  // ---- Internal application API (fast, reliable) ----
  app.get('/internal/employees', (req, res) => res.json({ data: getDataset().employees }));
  app.get('/internal/mappings', (req, res) => res.json({ data: getDataset().mappings }));

  return app;
}

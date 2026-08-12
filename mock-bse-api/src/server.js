import express from 'express';
import cors from 'cors';
import { db } from './db.js';
import { startPull, getJob, getJobResult, config } from './pullEngine.js';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 4001;

app.get('/health', (req, res) => {
  res.json({ ok: true, defaultPullDelayMs: config.DEFAULT_DELAY_MS, failureRate: config.FAILURE_RATE });
});

// ---- BSE Exchange API (slow, unreliable): async pull pattern ----
// Start a pull for the full client master. Returns instantly with a job id.
app.post('/bse/pulls/clients', (req, res) => {
  const delayMs = req.query.delayMs ? Number(req.query.delayMs) : undefined;
  const job = startPull('clients', {}, { delayMs });
  res.status(202).json(job);
});

// Start a pull for trades, optionally filtered by client and/or date range.
// Filters are applied when the pull completes (mirrors how a real bulk export works).
app.post('/bse/pulls/trades', (req, res) => {
  const { clientId, dateFrom, dateTo } = req.body || {};
  const delayMs = req.query.delayMs ? Number(req.query.delayMs) : undefined;
  const job = startPull('trades', { clientId, dateFrom, dateTo }, { delayMs });
  res.status(202).json(job);
});

// Cheap, fast status check - safe to poll frequently, always returns well under 30s.
app.get('/bse/pulls/:id', (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(job);
});

// Fetch the result once status === 'succeeded'.
app.get('/bse/pulls/:id/result', (req, res) => {
  const result = getJobResult(req.params.id);
  if (result.error === 'NOT_FOUND') return res.status(404).json(result);
  if (result.error === 'NOT_READY') return res.status(409).json(result);
  res.json(result);
});

// ---- Internal application API (fast, reliable, no pull needed) ----
app.get('/internal/employees', (req, res) => {
  res.json({ data: db.prepare('SELECT * FROM employees ORDER BY id').all() });
});

app.get('/internal/mappings', (req, res) => {
  res.json({ data: db.prepare('SELECT * FROM mappings').all() });
});

app.listen(PORT, () => {
  console.log(`Mock BSE API listening on :${PORT} (default pull delay ${config.DEFAULT_DELAY_MS}ms, failure rate ${config.FAILURE_RATE})`);
});

import express from 'express';
import cors from 'cors';
import { db } from './db.js';
import { startPull, getJob, getJobResult, config } from './pullEngine.js';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 4001;
// How long the 'timeout' failure mode hangs before responding - deliberately
// longer than the portal backend's own client-side call timeout (15s), so the
// caller aborts first and experiences an actual timeout, not a slow-but-complete response.
const TIMEOUT_MODE_HANG_MS = Number(process.env.MOCK_TIMEOUT_HANG_MS || 20000);

app.get('/health', (req, res) => {
  res.json({ ok: true, defaultPullDelayMs: config.DEFAULT_DELAY_MS, failureRate: config.FAILURE_RATE, failureModes: config.FAILURE_MODES });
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

// Fetch the result once status === 'succeeded'. This is where the four "response
// layer" failure modes get enacted (mid_pull already played out earlier, inside
// the job's own lifecycle in pullEngine.js) - each mirrors a real-world way an
// upstream integration can misbehave even after saying "your data is ready":
//   timeout           - never responds; the caller's own request eventually aborts
//   http500           - a 500 with no usable body, as if the gateway choked
//   connection_drop   - the TCP connection is destroyed mid-response
//   partial_response  - fewer records than the job's own resultCount promised
//   corrupted_payload - some records are missing fields / wrong types
app.get('/bse/pulls/:id/result', (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'NOT_FOUND' });
  if (job.status !== 'succeeded') return res.status(409).json({ error: 'NOT_READY', status: job.status });

  const mode = job.failureMode;

  if (mode === 'timeout') {
    const timer = setTimeout(() => {
      if (!res.writableEnded) res.json(getJobResult(job.id));
    }, TIMEOUT_MODE_HANG_MS);
    req.on('close', () => clearTimeout(timer));
    return;
  }

  if (mode === 'http500') {
    return res.status(500).json({ error: 'BSE_INTERNAL_ERROR', message: 'Internal error at the exchange gateway' });
  }

  if (mode === 'connection_drop') {
    res.socket.destroy();
    return;
  }

  const result = getJobResult(job.id);

  if (mode === 'partial_response' && Array.isArray(result.data)) {
    const keep = Math.max(0, Math.floor(result.data.length * (0.3 + Math.random() * 0.4)));
    return res.json({ data: result.data.slice(0, keep) });
  }

  if (mode === 'corrupted_payload' && Array.isArray(result.data) && result.data.length > 0) {
    const corrupted = result.data.map((row, i) => {
      if (i % 7 !== 0) return row; // corrupt roughly 1 in 7 records
      const bad = { ...row };
      delete bad.id; // strip a required field - the portal's validation must catch this
      return bad;
    });
    return res.json({ data: corrupted });
  }

  return res.json(result);
});

// ---- Internal application API (fast, reliable, no pull needed) ----
app.get('/internal/employees', (req, res) => {
  res.json({ data: db.prepare('SELECT * FROM employees ORDER BY id').all() });
});

app.get('/internal/mappings', (req, res) => {
  res.json({ data: db.prepare('SELECT * FROM mappings').all() });
});

app.listen(PORT, () => {
  console.log(`Mock BSE API listening on :${PORT} (default pull delay ${config.DEFAULT_DELAY_MS}ms, failure rate ${config.FAILURE_RATE}, modes: ${config.FAILURE_MODES.join(', ')})`);
});

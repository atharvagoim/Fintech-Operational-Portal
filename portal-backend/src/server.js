import express from 'express';
import cors from 'cors';
import http from 'node:http';
import { db } from './db.js';
import { initWsHub } from './wsHub.js';
import { startSyncLoop, getSyncStatus } from './syncEngine.js';
import { computeAllIncentives, computeIncentiveFor } from './incentives.js';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 4000;

// ---- Read APIs: every one of these reads only from the local SQLite replica,
// never live from BSE. That's what keeps them fast and available even if BSE
// is completely down - they only ever reflect "as of last successful sync". ----

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/api/sync-status', (req, res) => res.json(getSyncStatus()));

app.get('/api/clients', (req, res) => {
  res.json({ data: db.prepare('SELECT * FROM clients ORDER BY id').all() });
});

app.get('/api/trades', (req, res) => {
  const { clientId, dateFrom, dateTo } = req.query;
  const clauses = [];
  const params = {};
  if (clientId) { clauses.push('client_id = @clientId'); params.clientId = clientId; }
  if (dateFrom) { clauses.push('trade_date >= @dateFrom'); params.dateFrom = dateFrom; }
  if (dateTo) { clauses.push('trade_date <= @dateTo'); params.dateTo = dateTo; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  res.json({ data: db.prepare(`SELECT * FROM trades ${where} ORDER BY trade_date DESC`).all(params) });
});

app.get('/api/employees', (req, res) => {
  res.json({ data: db.prepare('SELECT id, name, email, role FROM employees ORDER BY id').all() });
});

app.get('/api/my-clients', (req, res) => {
  const { employeeId } = req.query;
  if (!employeeId) return res.status(400).json({ error: 'employeeId is required' });
  const data = db.prepare(`
    SELECT c.* FROM clients c
    JOIN mappings m ON m.client_id = c.id
    WHERE m.employee_id = ?
    ORDER BY c.id
  `).all(employeeId);
  res.json({ data });
});

app.get('/api/incentives', (req, res) => {
  const { employeeId } = req.query;
  if (!employeeId) return res.status(400).json({ error: 'employeeId is required' });
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId);
  if (!employee) return res.status(404).json({ error: 'unknown employee' });

  if (employee.role === 'management') {
    return res.json({ scope: 'all', data: computeAllIncentives() });
  }
  return res.json({ scope: 'own', data: [computeIncentiveFor(employeeId)] });
});

const server = http.createServer(app);
initWsHub(server);

server.listen(PORT, () => {
  console.log(`Portal backend listening on :${PORT}`);
  // Kick off the perpetual, event-driven sync loop (not a cron job - see syncEngine.js).
  startSyncLoop({ pullDelayHintMs: Number(process.env.MOCK_PULL_DELAY_HINT_MS || 10 * 60 * 1000) });
});

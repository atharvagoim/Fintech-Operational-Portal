// Deterministic fake dataset, generated in memory: every function instance
// produces identical rows and ids, so there is no database to seed or share.
// Dates are relative to today so the demo never goes stale.
const CLIENT_COUNT = 350;
const TRADES_PER_CLIENT_MIN = 5;
const TRADES_PER_CLIENT_MAX = 25;
const EMPLOYEE_COUNT = 20;

const SEGMENTS = ['Equity', 'F&O', 'Commodity', 'Currency'];
const CITIES = ['Mumbai', 'Pune', 'Delhi', 'Bengaluru', 'Ahmedabad', 'Chennai', 'Kolkata'];
const SYMBOLS = ['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'ITC', 'LT', 'AXISBANK', 'BAJFINANCE'];
const FIRST_NAMES = ['Aarav', 'Vivaan', 'Aditya', 'Isha', 'Meera', 'Kabir', 'Anaya', 'Riya', 'Dev', 'Sara', 'Karan', 'Priya', 'Arjun', 'Neha', 'Rohan', 'Tara', 'Yash', 'Diya', 'Ishaan', 'Zoya'];
const LAST_NAMES = ['Sharma', 'Verma', 'Patel', 'Reddy', 'Iyer', 'Nair', 'Gupta', 'Mehta', 'Joshi', 'Kulkarni'];

// mulberry32: tiny seeded PRNG.
function prng(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generate(today) {
  const random = prng(42);
  const rand = (min, max) => Math.floor(random() * (max - min + 1)) + min;
  const pick = (arr) => arr[rand(0, arr.length - 1)];
  const letter = () => String.fromCharCode(65 + rand(0, 25));
  const daysAgo = (days) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - rand(0, days));
    return d.toISOString().slice(0, 10);
  };

  const employees = [];
  for (let i = 0; i < EMPLOYEE_COUNT; i++) {
    const name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
    const isManagement = i < 3;
    employees.push({
      id: `EMP${String(i + 1).padStart(3, '0')}`,
      name,
      email: `${name.toLowerCase().replace(/\s+/g, '.')}@vexafintech.ai`,
      role: isManagement ? 'management' : 'rm',
      incentive_rate: isManagement ? 0 : Number((0.05 + random() * 0.1).toFixed(3)),
    });
  }
  const rms = employees.filter((e) => e.role === 'rm');

  const clients = [];
  const trades = [];
  const mappings = [];
  for (let i = 0; i < CLIENT_COUNT; i++) {
    const clientId = `CL${String(i + 1).padStart(4, '0')}`;
    clients.push({
      id: clientId,
      name: `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`,
      pan: `${Array.from({ length: 5 }, letter).join('')}${rand(1000, 9999)}${letter()}`,
      segment: pick(SEGMENTS),
      city: pick(CITIES),
      created_at: daysAgo(365),
    });
    mappings.push({ employee_id: pick(rms).id, client_id: clientId });

    const numTrades = rand(TRADES_PER_CLIENT_MIN, TRADES_PER_CLIENT_MAX);
    for (let t = 0; t < numTrades; t++) {
      const quantity = rand(1, 500);
      const price = Number((rand(50, 4000) + random()).toFixed(2));
      trades.push({
        id: `TR${String(trades.length + 1).padStart(6, '0')}`,
        client_id: clientId,
        symbol: pick(SYMBOLS),
        side: random() > 0.5 ? 'BUY' : 'SELL',
        quantity,
        price,
        brokerage: Number((quantity * price * 0.0005).toFixed(2)), // 5 bps flat, illustrative
        trade_date: daysAgo(180),
      });
    }
  }

  return { employees, clients, trades, mappings };
}

let cached = null;

export function getDataset() {
  const today = new Date().toISOString().slice(0, 10);
  if (cached?.today !== today) cached = { today, ...generate(today) };
  return cached;
}

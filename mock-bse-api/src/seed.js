// Seeds the mock BSE database with a few hundred clients, a few thousand trades,
// ~20 employees and employee-client mappings. Idempotent: wipes and re-seeds.
import { db } from './db.js';
import { nanoid } from 'nanoid';

const CLIENT_COUNT = 350;
const TRADES_PER_CLIENT_MIN = 5;
const TRADES_PER_CLIENT_MAX = 25;
const EMPLOYEE_COUNT = 20;

const SEGMENTS = ['Equity', 'F&O', 'Commodity', 'Currency'];
const CITIES = ['Mumbai', 'Pune', 'Delhi', 'Bengaluru', 'Ahmedabad', 'Chennai', 'Kolkata'];
const SYMBOLS = ['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'ITC', 'LT', 'AXISBANK', 'BAJFINANCE'];
const FIRST_NAMES = ['Aarav', 'Vivaan', 'Aditya', 'Isha', 'Meera', 'Kabir', 'Anaya', 'Riya', 'Dev', 'Sara', 'Karan', 'Priya', 'Arjun', 'Neha', 'Rohan', 'Tara', 'Yash', 'Diya', 'Ishaan', 'Zoya'];
const LAST_NAMES = ['Sharma', 'Verma', 'Patel', 'Reddy', 'Iyer', 'Nair', 'Gupta', 'Mehta', 'Joshi', 'Kulkarni'];

function rand(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function pick(arr) { return arr[rand(0, arr.length - 1)]; }
function randomDateWithinDays(days) {
  const d = new Date();
  d.setDate(d.getDate() - rand(0, days));
  return d.toISOString().slice(0, 10);
}

function seed() {
  const tx = db.transaction(() => {
    db.exec('DELETE FROM mappings; DELETE FROM trades; DELETE FROM clients; DELETE FROM employees;');

    // Employees: ~20, 3 of them management, rest RMs with an incentive rate.
    const employees = [];
    for (let i = 0; i < EMPLOYEE_COUNT; i++) {
      const name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
      const isManagement = i < 3;
      employees.push({
        id: `EMP${String(i + 1).padStart(3, '0')}`,
        name,
        email: `${name.toLowerCase().replace(/\s+/g, '.')}@arhamfintech.ai`,
        role: isManagement ? 'management' : 'rm',
        incentive_rate: isManagement ? 0 : Number((0.05 + Math.random() * 0.1).toFixed(3)),
      });
    }
    const insEmp = db.prepare('INSERT INTO employees (id, name, email, role, incentive_rate) VALUES (@id,@name,@email,@role,@incentive_rate)');
    for (const e of employees) insEmp.run(e);

    const rms = employees.filter((e) => e.role === 'rm');

    // Clients, each mapped to exactly one RM.
    const insClient = db.prepare('INSERT INTO clients (id, name, pan, segment, city, created_at) VALUES (@id,@name,@pan,@segment,@city,@created_at)');
    const insMapping = db.prepare('INSERT INTO mappings (employee_id, client_id) VALUES (?,?)');
    const insTrade = db.prepare('INSERT INTO trades (id, client_id, symbol, side, quantity, price, brokerage, trade_date) VALUES (@id,@client_id,@symbol,@side,@quantity,@price,@brokerage,@trade_date)');

    let tradeCount = 0;
    for (let i = 0; i < CLIENT_COUNT; i++) {
      const clientId = `CL${String(i + 1).padStart(4, '0')}`;
      const name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
      insClient.run({
        id: clientId,
        name,
        pan: `${Array.from({ length: 5 }, () => String.fromCharCode(65 + rand(0, 25))).join('')}${rand(1000, 9999)}${String.fromCharCode(65 + rand(0, 25))}`,
        segment: pick(SEGMENTS),
        city: pick(CITIES),
        created_at: randomDateWithinDays(365),
      });
      insMapping.run(pick(rms).id, clientId);

      const numTrades = rand(TRADES_PER_CLIENT_MIN, TRADES_PER_CLIENT_MAX);
      for (let t = 0; t < numTrades; t++) {
        const quantity = rand(1, 500);
        const price = Number((rand(50, 4000) + Math.random()).toFixed(2));
        const turnover = quantity * price;
        const brokerage = Number((turnover * 0.0005).toFixed(2)); // 5 bps flat, illustrative
        insTrade.run({
          id: nanoid(12),
          client_id: clientId,
          symbol: pick(SYMBOLS),
          side: Math.random() > 0.5 ? 'BUY' : 'SELL',
          quantity,
          price,
          brokerage,
          trade_date: randomDateWithinDays(180),
        });
        tradeCount++;
      }
    }

    console.log(`Seeded ${employees.length} employees, ${CLIENT_COUNT} clients, ${tradeCount} trades, ${CLIENT_COUNT} mappings.`);
  });

  tx();
}

seed();

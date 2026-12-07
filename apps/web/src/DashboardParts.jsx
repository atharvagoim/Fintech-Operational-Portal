// The three headline blocks shared by both dashboards: the stat strip, the
// brokerage chart card and the top-symbols list.
import { useState } from 'react';
import Icon from './Icons';
import { Sparkline, TrendChart } from './charts/Charts';
import { fmtINR, weekChange } from './format';

/** "+ 4.20% ↑" in green or red. `pill` renders the solid badge version. */
export function Change({ value, pill }) {
  if (value == null) return <span className="change">—</span>;
  const up = value >= 0;
  return (
    <span className={`change ${up ? 'up' : 'down'}${pill ? ' pill' : ''}`}>
      {up ? '+' : '−'}{Math.abs(value).toFixed(2)}% {up ? '↑' : '↓'}
    </span>
  );
}

/** tiles: [{ icon, title, spark?, rows: [[label, value]] }]. A row labelled
    "This week" holds a percentage change. */
export function PortfolioStrip({ tiles }) {
  return (
    <div className="card strip">
      {tiles.map((tile) => (
        <div className="tile" key={tile.title}>
          <div className="tile-head">
            <span className="coin"><Icon name={tile.icon} size={14} /></span>
            <b>{tile.title}</b>
            <Sparkline values={tile.spark} />
          </div>
          {tile.rows.map(([label, value]) => (
            <div className="tile-row" key={label}>
              <span>{label}</span>
              {label === 'This week' ? <Change value={value} /> : <strong>{value}</strong>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const RANGES = [{ label: '1 Week', days: 7 }, { label: '2 Weeks', days: 14 }];

export function BrokerageCard({ title, subtitle, data }) {
  const [days, setDays] = useState(14);
  const shown = data.slice(-days);
  const total = shown.reduce((s, d) => s + d.brokerage, 0);

  return (
    <div className="card chart-card">
      <div className="chart-card-head">
        <span className="coin large"><Icon name="rupee" size={18} /></span>
        <div>
          <h4>{title}</h4>
          <p className="muted">{subtitle}</p>
        </div>
        <div className="chart-card-total">
          <div><Change value={weekChange(data)} pill /> <b>{fmtINR(total)}</b></div>
          <p className="muted">Last {days} days</p>
        </div>
      </div>
      <div className="range-pills">
        {RANGES.map((r) => (
          <button key={r.days} className={r.days === days ? 'active' : ''} onClick={() => setDays(r.days)}>{r.label}</button>
        ))}
      </div>
      <TrendChart data={shown} />
    </div>
  );
}

const COIN_COLORS = ['#1fb259', '#f2545f', '#7fa83c', '#1450a3', '#0f62d6', '#16306b'];

export function SymbolList({ symbols }) {
  const total = symbols.reduce((s, d) => s + d.brokerage, 0);
  return (
    <div className="card symbol-list">
      <h4>Top symbols</h4>
      {symbols.map((s, i) => (
        <div className="symbol-row" key={s.symbol}>
          <span className="coin large" style={{ background: COIN_COLORS[i % COIN_COLORS.length] }}>{s.symbol.slice(0, 2)}</span>
          <div>
            <b>{s.symbol}</b>
            <p className="muted">{s.trades} trades</p>
          </div>
          <div className="symbol-value">
            <b>{fmtINR(s.brokerage)}</b>
            <p className="muted">{total ? ((s.brokerage / total) * 100).toFixed(1) : 0}% share</p>
          </div>
        </div>
      ))}
      {symbols.length === 0 && <p className="hint">No trade activity yet.</p>}
    </div>
  );
}

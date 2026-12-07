// Live BSE market data. Everything is fetched on demand: when the screen opens or
// a symbol / list is picked. Repeat views are served from cache.
import { useEffect, useState } from 'react';
import { api } from '../api';
import Icon from '../Icons';
import { TrendChart } from '../charts/Charts';
import { Change } from '../DashboardParts';
import { fmtINR } from '../format';

const RANGES = [{ label: '1 Month', days: 22 }, { label: '3 Months', days: 66 }, { label: '6 Months', days: 124 }, { label: '1 Year', days: 260 }];

/** Runs `load` whenever `key` changes, ignoring answers that arrive too late. */
function useOnDemand(load, key) {
  const [state, setState] = useState({ key: null, data: null, error: '' });

  useEffect(() => {
    let stale = false;
    load()
      .then((data) => { if (!stale) setState({ key, data, error: '' }); })
      .catch((err) => { if (!stale) setState({ key, data: null, error: err.message }); });
    return () => { stale = true; };
    // `key` identifies the request; `load` is recreated every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state.key === key ? state : { data: null, error: '' };
}

const price = (n) => fmtINR(n, 2);

function StockCard({ symbol }) {
  const quote = useOnDemand(() => api.quote(symbol), symbol);
  const history = useOnDemand(() => api.priceHistory(symbol), symbol);
  const [days, setDays] = useState(RANGES[1].days);

  const q = quote.data;
  const rows = (history.data?.data ?? []).slice(-days).map((p) => ({ ...p, day: p.date }));

  return (
    <div className="card chart-card">
      <div className="chart-card-head">
        <span className="coin large">{symbol.slice(0, 2)}</span>
        <div>
          <h4>{symbol}</h4>
          <p className="muted">{q ? `BSE ${q.scripcode}` : 'Bombay Stock Exchange'}</p>
        </div>
        {q && (
          <div className="chart-card-total">
            <div>
              <Change value={q.prev_close ? ((q.close - q.prev_close) / q.prev_close) * 100 : null} pill /> <b>{price(q.close)}</b>
            </div>
            <p className="muted">Fetched at {new Date(q.fetched_at).toLocaleTimeString()}</p>
          </div>
        )}
      </div>

      <div className="range-pills">
        {RANGES.map((r) => (
          <button key={r.days} className={r.days === days ? 'active' : ''} onClick={() => setDays(r.days)}>{r.label}</button>
        ))}
      </div>

      {(quote.error || history.error) && <p className="market-error">{quote.error || history.error}</p>}

      {q && (
        <div className="quote-row">
          {[['Open', q.open], ['High', q.high], ['Low', q.low], ['Previous close', q.prev_close]].map(([label, value]) => (
            <div className="stat-card" key={label}>
              <div className="stat-value">{price(value)}</div>
              <div className="stat-label">{label}</div>
            </div>
          ))}
        </div>
      )}

      {history.data && (
        <TrendChart
          data={rows}
          valueKey="price"
          fromZero={false}
          format={(n) => fmtINR(n)}
          detail={(d) => ` · ${d.volume.toLocaleString('en-IN')} shares`}
        />
      )}
      {!history.data && !history.error && <p className="hint">Loading…</p>}
    </div>
  );
}

function Movers({ onPick }) {
  const [type, setType] = useState('gainers');
  const { data, error } = useOnDemand(() => api.movers({ type, by: 'index', name: 'BSE 100' }), type);

  return (
    <div className="card movers">
      <h4>BSE 100 movers</h4>
      <div className="range-pills">
        {['gainers', 'losers'].map((t) => (
          <button key={t} className={t === type ? 'active' : ''} onClick={() => setType(t)}>{t === 'gainers' ? 'Gainers' : 'Losers'}</button>
        ))}
      </div>
      {error && <p className="market-error">{error}</p>}
      {!data && !error && <p className="hint">Loading…</p>}
      <div className="movers-list">
        {data?.data.slice(0, 20).map((m) => (
          <button className="symbol-row" key={m.scrip_cd} onClick={() => onPick(m.scripname)}>
            <div>
              <b>{m.scripname}</b>
              <p className="muted">{m.LONG_NAME}</p>
            </div>
            <div className="symbol-value">
              <b>{price(m.ltradert)}</b>
              <p className="muted"><Change value={Number(m.change_percent)} /></p>
            </div>
          </button>
        ))}
        {data?.data.length === 0 && <p className="hint">Nothing to show right now.</p>}
      </div>
    </div>
  );
}

function Announcements({ symbol }) {
  const { data, error } = useOnDemand(() => api.announcements(symbol), symbol);

  return (
    <div className="card">
      <h4>Announcements{data ? ` (${data.total} in the last year)` : ''}</h4>
      {error && <p className="market-error">{error}</p>}
      {!data && !error && <p className="hint">Loading…</p>}
      {data?.data.slice(0, 8).map((a) => (
        <div className="announcement" key={a.NEWSID}>
          <b>{a.NEWSSUB}</b>
          <p className="muted">
            {[a.CATEGORYNAME, a.NEWS_DT && new Date(a.NEWS_DT).toLocaleDateString()].filter(Boolean).join(' · ')}
          </p>
        </div>
      ))}
      {data?.data.length === 0 && <p className="hint">No announcements.</p>}
    </div>
  );
}

export default function Market() {
  const [symbol, setSymbol] = useState('HDFCBANK');
  const [input, setInput] = useState('');

  function submit(e) {
    e.preventDefault();
    const next = input.trim().toUpperCase();
    if (next) setSymbol(next);
    setInput('');
  }

  return (
    <div className="dashboard">
      <div className="section-head">
        <h2>Market</h2>
        <form className="market-search" onSubmit={submit}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Symbol, e.g. TCS" aria-label="BSE symbol" />
          <button type="submit"><Icon name="search" size={14} /></button>
        </form>
      </div>

      <div className="dash-grid">
        <StockCard symbol={symbol} />
        <Movers onPick={setSymbol} />
      </div>
      <Announcements symbol={symbol} />
      <p className="hint">Data from unofficial BSE endpoints. For internal use only, not for redistribution.</p>
    </div>
  );
}

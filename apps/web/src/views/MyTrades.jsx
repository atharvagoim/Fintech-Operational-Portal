import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import Pagination from '../Pagination';

// Trades for the logged-in RM's own clients only - GET /api/my-trades never
// accepts an employee identifier from this component; the server derives it
// from the JWT.
export default function MyTrades({ initialQ = '' }) {
  const [trades, setTrades] = useState([]);
  const [meta, setMeta] = useState({ totalRecords: 0, totalPages: 1, currentPage: 1 });
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(initialQ);
  const [symbol, setSymbol] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState('trade_date');
  const [dir, setDir] = useState('desc');

  const load = useCallback(() => {
    api.myTrades({ page, limit: 25, q, symbol, dateFrom, dateTo, sort, dir }).then((r) => { setTrades(r.data); setMeta(r); });
  }, [page, q, symbol, dateFrom, dateTo, sort, dir]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'resource:updated' && event.resource === 'trades') load(); });

  function updateFilter(setter) {
    return (e) => { setter(e.target.value); setPage(1); };
  }

  function toggleSort(col) {
    if (sort === col) setDir(dir === 'asc' ? 'desc' : 'asc');
    else { setSort(col); setDir('desc'); }
  }

  const sortArrow = (col) => (sort === col ? (dir === 'asc' ? ' ▲' : ' ▼') : '');

  return (
    <div>
      <h2>My Trades</h2>
      <div className="filters">
        <input placeholder="Search symbol, client, or trade ID…" value={q} onChange={updateFilter(setQ)} />
        <input placeholder="Symbol (e.g. TCS)" value={symbol} onChange={updateFilter(setSymbol)} />
        <label className="filter-label"><span>From</span> <input type="date" value={dateFrom} onChange={updateFilter(setDateFrom)} /></label>
        <label className="filter-label"><span>To</span> <input type="date" value={dateTo} onChange={updateFilter(setDateTo)} /></label>
      </div>
      <table>
        <thead>
          <tr>
            <th className="sortable" onClick={() => toggleSort('trade_date')}>Date{sortArrow('trade_date')}</th>
            <th>Client</th>
            <th className="sortable" onClick={() => toggleSort('symbol')}>Symbol{sortArrow('symbol')}</th>
            <th>Side</th>
            <th className="sortable" onClick={() => toggleSort('quantity')}>Qty{sortArrow('quantity')}</th>
            <th className="sortable" onClick={() => toggleSort('price')}>Price{sortArrow('price')}</th>
            <th className="sortable" onClick={() => toggleSort('brokerage')}>Brokerage{sortArrow('brokerage')}</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => (
            <tr key={t.id}>
              <td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>{t.side}</td>
              <td>{t.quantity}</td><td>{t.price}</td><td>{t.brokerage}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination currentPage={meta.currentPage} totalPages={meta.totalPages} totalRecords={meta.totalRecords} onPageChange={setPage} />
    </div>
  );
}

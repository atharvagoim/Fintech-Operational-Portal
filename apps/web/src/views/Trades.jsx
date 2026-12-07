import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';
import Pagination from '../Pagination';

export default function Trades() {
  const [trades, setTrades] = useState([]);
  const [meta, setMeta] = useState({ totalRecords: 0, totalPages: 1, currentPage: 1 });
  const [page, setPage] = useState(1);
  const [clientId, setClientId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [symbol, setSymbol] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loadedAt, setLoadedAt] = useState(null);

  const load = useCallback(() => {
    api.trades({ page, limit: 25, clientId, employeeId, symbol, dateFrom, dateTo }).then((r) => {
      setTrades(r.data);
      setMeta(r);
      setLoadedAt(new Date());
    });
  }, [page, clientId, employeeId, symbol, dateFrom, dateTo]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.type === 'resource:updated' && event.resource === 'trades') load(); });

  function updateFilter(setter) {
    return (e) => { setter(e.target.value); setPage(1); };
  }

  return (
    <div>
      <h2>Trades {loadedAt && <span className="asof"> — updated {loadedAt.toLocaleTimeString()}</span>}</h2>
      <div className="filters">
        <input placeholder="Client ID (e.g. CL0001)" value={clientId} onChange={updateFilter(setClientId)} />
        <input placeholder="Employee ID (e.g. EMP001)" value={employeeId} onChange={updateFilter(setEmployeeId)} />
        <input placeholder="Symbol (e.g. TCS)" value={symbol} onChange={updateFilter(setSymbol)} />
        <label className="filter-label"><span>From</span> <input type="date" value={dateFrom} onChange={updateFilter(setDateFrom)} /></label>
        <label className="filter-label"><span>To</span> <input type="date" value={dateTo} onChange={updateFilter(setDateTo)} /></label>
      </div>
      <table>
        <thead><tr><th>Date</th><th>Client</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Price</th><th>Brokerage</th></tr></thead>
        <tbody>
          {trades.map((t) => (
            <tr key={t.id}>
              <td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>{t.side}</td>
              <td>{t.quantity}</td><td>{t.price}</td><td>{t.brokerage}</td>
            </tr>
          ))}
          {trades.length === 0 && <tr><td colSpan={7} className="hint">No trades found.</td></tr>}
        </tbody>
      </table>
      <Pagination currentPage={meta.currentPage} totalPages={meta.totalPages} totalRecords={meta.totalRecords} onPageChange={setPage} />
    </div>
  );
}

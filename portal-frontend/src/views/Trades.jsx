import { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { useLiveSync } from '../useLiveSync';

export default function Trades() {
  const [trades, setTrades] = useState([]);
  const [clientId, setClientId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loadedAt, setLoadedAt] = useState(null);

  const load = useCallback(() => {
    api.trades({ clientId, dateFrom, dateTo }).then((r) => {
      setTrades(r.data);
      setLoadedAt(new Date());
    });
  }, [clientId, dateFrom, dateTo]);

  useEffect(load, [load]);
  useLiveSync((event) => { if (event.resource === 'trades') load(); });

  return (
    <div>
      <h2>Trades ({trades.length}){loadedAt && <span className="asof"> — updated {loadedAt.toLocaleTimeString()}</span>}</h2>
      <div className="filters">
        <input placeholder="Client ID (e.g. CL0001)" value={clientId} onChange={(e) => setClientId(e.target.value)} />
        <label>From <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} /></label>
        <label>To <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} /></label>
      </div>
      <table>
        <thead><tr><th>Date</th><th>Client</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Price</th><th>Brokerage</th></tr></thead>
        <tbody>
          {trades.slice(0, 500).map((t) => (
            <tr key={t.id}>
              <td>{t.trade_date}</td><td>{t.client_id}</td><td>{t.symbol}</td><td>{t.side}</td>
              <td>{t.quantity}</td><td>{t.price}</td><td>{t.brokerage}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {trades.length > 500 && <p className="hint">Showing first 500 of {trades.length} matching trades.</p>}
    </div>
  );
}

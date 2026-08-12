const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

async function get(path) {
  const res = await fetch(`${API_URL}${path}`);
  if (!res.ok) throw new Error(`API error ${res.status} on ${path}`);
  return res.json();
}

export const api = {
  clients: () => get('/api/clients'),
  trades: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    return get(`/api/trades${qs ? `?${qs}` : ''}`);
  },
  employees: () => get('/api/employees'),
  myClients: (employeeId) => get(`/api/my-clients?employeeId=${employeeId}`),
  incentives: (employeeId) => get(`/api/incentives?employeeId=${employeeId}`),
  syncStatus: () => get('/api/sync-status'),
};

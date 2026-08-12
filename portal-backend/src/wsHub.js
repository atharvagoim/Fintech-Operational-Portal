// Broadcasts "resource updated" events to all connected browser tabs so open
// screens can refresh their data in place, without the user reloading the page.
import { WebSocketServer } from 'ws';

let wss = null;

export function initWsHub(server) {
  wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (socket) => {
    socket.send(JSON.stringify({ type: 'hello', message: 'connected to portal live-update channel' }));
  });
  return wss;
}

export function broadcast(event) {
  if (!wss) return;
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
}

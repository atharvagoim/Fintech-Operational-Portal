// Exercises the real WebSocket hub against a real (but ephemeral, port-0)
// HTTP server and a real `ws` client - not mocked, since the hub's entire
// job is wiring actual sockets together correctly.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import WebSocket from 'ws';
import { initWsHub, broadcast, getConnectedClientCount } from '../../src/wsHub.js';

let server;
let baseWsUrl;

beforeAll(async () => {
  server = http.createServer();
  initWsHub(server);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  baseWsUrl = `ws://127.0.0.1:${port}/ws`;
});

afterAll(async () => {
  // Plain server.close() waits for every connection (including upgraded
  // WebSocket sockets) to end gracefully, which can hang indefinitely if a
  // test's socket wasn't fully torn down yet. Force-close what's left so the
  // test file always terminates.
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

function connect() {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(baseWsUrl);
    // Attach the message listener at socket-creation time (not after 'open'
    // resolves) and buffer everything into a queue. The server sends its
    // `hello` message synchronously in the 'connection' handler, which can
    // arrive at/around the same time as the client's 'open' event fires -
    // if we waited until after connect() resolved to start listening, that
    // message could be silently dropped and nextMessage() would hang
    // forever waiting for a message that will never re-arrive.
    const queue = [];
    let waiter = null;
    socket.on('message', (data) => {
      const parsed = JSON.parse(data.toString());
      if (waiter) {
        const resolveWaiter = waiter;
        waiter = null;
        resolveWaiter(parsed);
      } else {
        queue.push(parsed);
      }
    });
    socket.next = () => new Promise((res) => {
      if (queue.length) res(queue.shift());
      else waiter = res;
    });
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function nextMessage(socket) {
  return socket.next();
}

describe('WebSocket hub - connection', () => {
  it('a client connects successfully and receives a hello message', async () => {
    const socket = await connect();
    const msg = await nextMessage(socket);
    expect(msg).toEqual({ type: 'hello', message: expect.any(String) });
    socket.close();
    // Give the server a tick to notice the close before the next test reads
    // getConnectedClientCount() - otherwise this connection's teardown can
    // still be in flight and pollute the next test's "before" count.
    await new Promise((r) => setTimeout(r, 100));
  });

  it('getConnectedClientCount reflects currently-open connections', async () => {
    const before = getConnectedClientCount();
    const a = await connect();
    await nextMessage(a); // consume hello
    const b = await connect();
    await nextMessage(b);
    expect(getConnectedClientCount()).toBe(before + 2);

    a.close();
    b.close();
    // give the server a tick to notice the close
    await new Promise((r) => setTimeout(r, 100));
    expect(getConnectedClientCount()).toBe(before);
  });
});

describe('WebSocket hub - broadcast (sync completion / dashboard updates)', () => {
  it('broadcasts a sync:status event to every connected client', async () => {
    const a = await connect();
    await nextMessage(a);
    const b = await connect();
    await nextMessage(b);

    const event = { type: 'sync:status', resource: 'trades', status: 'completed', at: new Date().toISOString() };
    const [msgA, msgB] = await Promise.all([nextMessage(a), nextMessage(b), Promise.resolve(broadcast(event))]);
    expect(msgA).toEqual(event);
    expect(msgB).toEqual(event);

    a.close();
    b.close();
  });

  it('broadcasts a resource:updated event (what drives dashboard live-refresh)', async () => {
    const client = await connect();
    await nextMessage(client); // hello

    const event = { type: 'resource:updated', resource: 'clients', syncedAt: new Date().toISOString(), count: 5 };
    const [received] = await Promise.all([nextMessage(client), Promise.resolve(broadcast(event))]);
    expect(received).toEqual(event);
    client.close();
  });

  it('does not throw when broadcasting with zero connected clients', () => {
    expect(() => broadcast({ type: 'sync:status', resource: 'clients', status: 'idle' })).not.toThrow();
  });

  it('a client that has disconnected does not receive further broadcasts (no crash)', async () => {
    const socket = await connect();
    await nextMessage(socket);
    socket.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(() => broadcast({ type: 'sync:status', resource: 'clients', status: 'running' })).not.toThrow();
  });
});

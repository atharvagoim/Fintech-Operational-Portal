import { useEffect, useRef, useState } from 'react';

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:4000/ws';

// Keeps a single WebSocket connection open and forwards every server-pushed event
// ("resource:updated" when a sync lands new data, "sync:status" whenever a
// resource's sync state changes) to the caller. Views subscribe to the resources
// they care about and refetch (from the local API, still instant) whenever a
// relevant event arrives - this is what satisfies "open screens update without the
// user refreshing the page", for both data views and the sync status indicators.
export function useLiveSync(onEvent) {
  const [connected, setConnected] = useState(false);
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    let socket;
    let reconnectTimer;

    function connect() {
      socket = new WebSocket(WS_URL);
      socket.onopen = () => setConnected(true);
      socket.onclose = () => {
        setConnected(false);
        reconnectTimer = setTimeout(connect, 2000);
      };
      socket.onerror = () => socket.close();
      socket.onmessage = (msg) => {
        try {
          const event = JSON.parse(msg.data);
          if (event.type === 'resource:updated' || event.type === 'sync:status') handlerRef.current?.(event);
        } catch {
          // ignore malformed frames
        }
      };
    }
    connect();

    return () => {
      clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, []);

  return { connected };
}

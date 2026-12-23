import { useEffect, useRef, useState } from "react";
import { wsUrl } from "./api";

export interface LiveEvent { type: string; meeting_id: string; data: any }

/** Subscribe to live events for one meeting (or "*"), reconnecting with backoff. */
export function useEvents(meeting: string, onEvent: (e: LiveEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 500;
    let timer: number | undefined;
    const open = () => {
      ws = new WebSocket(wsUrl(meeting));
      ws.onopen = () => { setConnected(true); retry = 500; };
      ws.onmessage = (m) => {
        try { const e = JSON.parse(m.data); if (e.type !== "ping") handler.current(e); } catch { /* ignore */ }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) timer = window.setTimeout(open, retry = Math.min(retry * 2, 10000));
      };
    };
    open();
    return () => { closed = true; window.clearTimeout(timer); ws?.close(); };
  }, [meeting]);

  return connected;
}

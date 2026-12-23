import { useEffect, useRef, useState } from "react";
import { isDemo, wsUrl } from "./api";
import type { LiveEvent } from "./types";

export type EventHandler = (e: LiveEvent) => void;

function parseEvent(raw: unknown): LiveEvent | null {
  if (typeof raw !== "string") return null;
  try {
    const e = JSON.parse(raw) as Partial<LiveEvent>;
    if (!e || typeof e.type !== "string") return null;
    return { meeting_id: "", data: null, ...e } as LiveEvent;
  } catch {
    return null;
  }
}

/**
 * Subscribe to live events for one meeting id, or "*" for all. Reconnects with exponential backoff.
 * In demo mode the in-browser simulator is used instead of a WebSocket.
 * Returns an unsubscribe function.
 */
export function subscribe(meeting: string, onEvent: EventHandler, onConnection?: (connected: boolean) => void): () => void {
  let closed = false;
  if (isDemo()) {
    let off: (() => void) | undefined;
    void import("./demo/server").then((m) => {
      if (closed) return;
      off = m.demoSubscribe(meeting, onEvent);
      onConnection?.(true);
    });
    return () => {
      closed = true;
      off?.();
    };
  }
  let ws: WebSocket | null = null;
  let retry = 500;
  let timer: number | undefined;
  const open = () => {
    ws = new WebSocket(wsUrl(meeting));
    ws.onopen = () => {
      retry = 500;
      onConnection?.(true);
    };
    ws.onmessage = (m: MessageEvent) => {
      const e = parseEvent(m.data);
      if (e && e.type !== "ping") onEvent(e);
    };
    ws.onclose = () => {
      onConnection?.(false);
      if (!closed) {
        retry = Math.min(retry * 2, 10000);
        timer = window.setTimeout(open, retry);
      }
    };
  };
  open();
  return () => {
    closed = true;
    window.clearTimeout(timer);
    ws?.close();
  };
}

/** React hook around `subscribe`. Returns whether the stream is connected. */
export function useEvents(meeting: string | null, onEvent: EventHandler): boolean {
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!meeting) return;
    return subscribe(meeting, (e) => handler.current(e), setConnected);
  }, [meeting]);
  return connected;
}

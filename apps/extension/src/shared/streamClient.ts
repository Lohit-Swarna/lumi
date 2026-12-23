// WebSocket client for the extension stream: binary PCM frames up, JSON events down.
// Reconnects with backoff and buffers a few seconds of audio (and pending control messages)
// while the connection is down. Runs in the offscreen document; transport is injectable for tests.

import { Backoff, DEFAULT_BACKOFF, type BackoffOptions } from "./backoff";
import { encodeClientMessage, parseServerEvent, type ClientMessage, type ServerEvent } from "./protocol";

export interface WsLike {
  readonly readyState: number;
  binaryType: string;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export type WsFactory = (url: string) => WsLike;

export type ConnState = "connecting" | "open" | "reconnecting" | "closed";
export type FatalKind = "auth" | "not_found" | "ended";
export type ProbeResult = "ok" | "auth" | "not_found" | "down";

export interface StateInfo {
  attempt: number;
  delayMs?: number;
  code?: number;
  backendDown?: boolean;
}

export interface StreamStats {
  bytesSent: number;
  framesSent: number;
  bufferedBytes: number;
  droppedBytes: number;
  reconnects: number;
}

export interface StreamClientOptions {
  url: string;
  factory: WsFactory;
  onEvent: (ev: ServerEvent) => void;
  onState?: (state: ConnState, info: StateInfo) => void;
  onFatal?: (kind: FatalKind, message: string) => void;
  /** Asked after repeated handshake failures to tell "backend down" from "token rejected". */
  probe?: () => Promise<ProbeResult>;
  backoff?: BackoffOptions;
  rand?: () => number;
  /** Audio kept while disconnected. 16 kHz * 2 bytes * 5 s = 160 000 bytes. */
  maxBufferBytes?: number;
  maxQueuedMessages?: number;
  pingMs?: number;
}

const OPEN = 1;
const AUTH_CODES = new Set([4401, 4403, 1008]);
const NOT_FOUND_CODES = new Set([4404]);

export class StreamClient {
  private ws: WsLike | null = null;
  private state: ConnState = "closed";
  private backoff: Backoff;
  private audio: ArrayBuffer[] = [];
  private queue: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private failuresSinceOpen = 0;
  private everOpened = false;
  private stopped = false; // hard closed: no more reconnects
  private stopping = false; // {"type":"stop"} requested
  readonly stats: StreamStats = { bytesSent: 0, framesSent: 0, bufferedBytes: 0, droppedBytes: 0, reconnects: 0 };
  private readonly maxBuffer: number;
  private readonly maxQueue: number;

  constructor(private opts: StreamClientOptions) {
    this.backoff = new Backoff(opts.backoff ?? DEFAULT_BACKOFF, opts.rand);
    this.maxBuffer = opts.maxBufferBytes ?? 160_000;
    this.maxQueue = opts.maxQueuedMessages ?? 200;
  }

  get connState(): ConnState {
    return this.state;
  }

  get isStopping(): boolean {
    return this.stopping;
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  /** Send one PCM16 frame, or buffer it (dropping the oldest audio beyond the cap) while disconnected. */
  sendAudio(frame: ArrayBuffer): void {
    if (this.stopped || this.stopping) return;
    if (this.ws && this.ws.readyState === OPEN && this.state === "open") {
      this.ws.send(frame);
      this.stats.bytesSent += frame.byteLength;
      this.stats.framesSent++;
      return;
    }
    this.audio.push(frame);
    this.stats.bufferedBytes += frame.byteLength;
    while (this.stats.bufferedBytes > this.maxBuffer && this.audio.length) {
      const old = this.audio.shift()!;
      this.stats.bufferedBytes -= old.byteLength;
      this.stats.droppedBytes += old.byteLength;
    }
  }

  send(msg: ClientMessage): void {
    if (this.stopped) return;
    const text = encodeClientMessage(msg);
    if (this.ws && this.ws.readyState === OPEN && this.state === "open") {
      this.ws.send(text);
      return;
    }
    if (msg.type === "ping") return;
    this.queue.push(text);
    if (this.queue.length > this.maxQueue) this.queue.shift();
  }

  /** Ask the server to finalise the session. The connection stays open for `status` ended + `summary`. */
  requestStop(): void {
    if (this.stopping || this.stopped) return;
    this.send({ type: "stop" });
    this.stopping = true;
    // audio still buffered is useless once stop is sent after it; flush happens on open before stop
  }

  /** Close for good (no reconnect). */
  close(code = 1000, reason = "client closed"): void {
    this.stopped = true;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onopen = null;
      try {
        ws.close(code, reason);
      } catch {
        /* ignore */
      }
    }
    this.setState("closed", { attempt: this.backoff.attempts });
  }

  // ------------------------------------------------------------------ internals

  private setState(state: ConnState, info: StateInfo): void {
    this.state = state;
    this.opts.onState?.(state, info);
  }

  private clearTimers(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.timer = null;
    this.pingTimer = null;
  }

  private connect(): void {
    if (this.stopped) return;
    this.setState(this.everOpened || this.backoff.attempts > 0 ? "reconnecting" : "connecting", { attempt: this.backoff.attempts });
    let ws: WsLike;
    try {
      ws = this.opts.factory(this.opts.url);
    } catch {
      this.scheduleReconnect(1006);
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.everOpened = true;
      this.failuresSinceOpen = 0;
      this.backoff.reset();
      this.setState("open", { attempt: 0 });
      this.flush();
      this.pingTimer = setInterval(() => this.send({ type: "ping" }), this.opts.pingMs ?? 20_000);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      const parsed = parseServerEvent(ev.data);
      if (!parsed) return;
      this.opts.onEvent(parsed);
    };
    ws.onerror = () => {
      /* onclose follows */
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      if (this.stopped) return;
      if (AUTH_CODES.has(ev.code)) return this.fatal("auth", "The backend rejected the API token (WebSocket closed with code " + ev.code + ").");
      if (NOT_FOUND_CODES.has(ev.code)) return this.fatal("not_found", "The backend no longer knows this session.");
      if (ev.code === 1000 && opened) return this.fatal("ended", "The backend ended the session.");
      if (!opened) this.failuresSinceOpen++;
      this.scheduleReconnect(ev.code);
    };
  }

  private fatal(kind: FatalKind, message: string): void {
    this.close(1000, kind);
    this.opts.onFatal?.(kind, message);
  }

  private scheduleReconnect(code: number): void {
    if (this.stopped) return;
    const delay = this.backoff.next();
    this.stats.reconnects++;
    const info: StateInfo = { attempt: this.backoff.attempts, delayMs: delay, code };
    const shouldProbe = this.opts.probe && this.failuresSinceOpen > 0 && this.failuresSinceOpen % 3 === 0;
    if (shouldProbe) {
      this.opts.probe!().then(
        (result) => {
          if (this.stopped) return;
          if (result === "auth") return this.fatal("auth", "The backend rejected the API token. Set the token in MeetMind settings.");
          if (result === "not_found") return this.fatal("not_found", "The backend no longer knows this session.");
          this.setState("reconnecting", { ...info, backendDown: result === "down" });
        },
        () => this.setState("reconnecting", { ...info, backendDown: true }),
      );
    } else {
      this.setState("reconnecting", info);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect();
    }, delay);
  }

  private flush(): void {
    const ws = this.ws;
    if (!ws) return;
    // Control messages first, except "stop", which must follow the audio it finalises.
    const stops = this.queue.filter((q) => q.includes('"type":"stop"'));
    for (const text of this.queue) if (!stops.includes(text)) ws.send(text);
    this.queue = [];
    for (const frame of this.audio) {
      ws.send(frame);
      this.stats.bytesSent += frame.byteLength;
      this.stats.framesSent++;
    }
    this.audio = [];
    this.stats.bufferedBytes = 0;
    for (const text of stops) ws.send(text);
  }
}

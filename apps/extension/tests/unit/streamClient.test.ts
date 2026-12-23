import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StreamClient, type WsLike, type ConnState, type FatalKind } from "../../src/shared/streamClient";
import type { ServerEvent } from "../../src/shared/protocol";

class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  readyState = 0;
  binaryType = "blob";
  sent: (string | ArrayBuffer)[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(data: string | ArrayBuffer) {
    if (this.readyState !== 1) throw new Error("not open");
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  // test controls
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  serverClose(code: number) {
    this.readyState = 3;
    this.onclose?.({ code, reason: "" });
  }
  push(obj: unknown) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  texts() {
    return this.sent.filter((s): s is string => typeof s === "string").map((s) => JSON.parse(s));
  }
  binaryBytes() {
    return this.sent.filter((s): s is ArrayBuffer => typeof s !== "string").reduce((a, b) => a + b.byteLength, 0);
  }
}

function make(extra: Partial<ConstructorParameters<typeof StreamClient>[0]> = {}) {
  const events: ServerEvent[] = [];
  const states: ConnState[] = [];
  const fatals: FatalKind[] = [];
  const client = new StreamClient({
    url: "ws://localhost:8000/api/extension/sessions/m1/stream?token=t",
    factory: (u) => new FakeWs(u),
    onEvent: (e) => events.push(e),
    onState: (s) => states.push(s),
    onFatal: (k) => fatals.push(k),
    backoff: { baseMs: 100, maxMs: 1000, factor: 2, jitter: 0 },
    maxBufferBytes: 24_000, // 3 frames of 8000 bytes
    pingMs: 20_000,
    ...extra,
  });
  return { client, events, states, fatals };
}

const frame = () => new ArrayBuffer(8000);
const last = () => FakeWs.all[FakeWs.all.length - 1];

beforeEach(() => {
  FakeWs.all = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("StreamClient", () => {
  it("sends binary audio and JSON once open, and parses server events", () => {
    const { client, events } = make();
    client.start();
    last().open();
    client.sendAudio(frame());
    client.send({ type: "chat", sender: "Priya", text: "hi" });
    expect(last().binaryBytes()).toBe(8000);
    expect(last().texts()).toEqual([{ type: "chat", sender: "Priya", text: "hi" }]);
    expect(last().binaryType).toBe("arraybuffer");
    last().push({ type: "segment", meeting_id: "m1", data: { id: 1, text: "Hello" } });
    last().push({ type: "bogus" });
    expect(events.map((e) => e.type)).toEqual(["segment"]);
    expect(client.stats).toMatchObject({ bytesSent: 8000, framesSent: 1 });
  });

  it("buffers a few seconds of audio while reconnecting, dropping the oldest", () => {
    const { client, states } = make();
    client.start();
    last().open();
    last().serverClose(1006);
    expect(states.at(-1)).toBe("reconnecting");
    for (let i = 0; i < 5; i++) client.sendAudio(frame());
    expect(client.stats.bufferedBytes).toBe(24_000);
    expect(client.stats.droppedBytes).toBe(16_000);
    client.send({ type: "ask", question: "Q?" });
    vi.advanceTimersByTime(100);
    expect(FakeWs.all).toHaveLength(2);
    last().open();
    expect(last().binaryBytes()).toBe(24_000);
    expect(last().texts()).toEqual([{ type: "ask", question: "Q?" }]);
    expect(client.stats.bufferedBytes).toBe(0);
  });

  it("backs off exponentially between failed attempts and resets after a successful open", () => {
    const { client } = make();
    client.start();
    last().serverClose(1006); // never opened
    vi.advanceTimersByTime(99);
    expect(FakeWs.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWs.all).toHaveLength(2);
    last().serverClose(1006);
    vi.advanceTimersByTime(199);
    expect(FakeWs.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWs.all).toHaveLength(3);
    last().open();
    last().serverClose(1012);
    vi.advanceTimersByTime(100);
    expect(FakeWs.all).toHaveLength(4);
  });

  it("probes after repeated handshake failures and stops on a rejected token", async () => {
    const probe = vi.fn(async () => "auth" as const);
    const { client, fatals } = make({ probe });
    client.start();
    for (let i = 0; i < 3; i++) {
      last().serverClose(1006);
      if (i < 2) vi.advanceTimersByTime(1000);
    }
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.runOnlyPendingTimersAsync();
    expect(fatals).toEqual(["auth"]);
    expect(client.connState).toBe("closed");
  });

  it("treats auth / not-found close codes as fatal and never reconnects", () => {
    const a = make();
    a.client.start();
    last().serverClose(4401);
    expect(a.fatals).toEqual(["auth"]);
    vi.advanceTimersByTime(10_000);
    expect(FakeWs.all).toHaveLength(1);
    const b = make();
    b.client.start();
    last().serverClose(4404);
    expect(b.fatals).toEqual(["not_found"]);
  });

  it("stop is sent after buffered audio, and later audio is ignored", () => {
    const { client, fatals } = make();
    client.start();
    client.sendAudio(frame());
    client.requestStop();
    client.sendAudio(frame());
    last().open();
    const sent = last().sent;
    expect(typeof sent[0]).not.toBe("string");
    expect(JSON.parse(sent[sent.length - 1] as string)).toEqual({ type: "stop" });
    expect(last().binaryBytes()).toBe(8000);
    last().serverClose(1000);
    expect(fatals).toEqual(["ended"]);
  });

  it("pings while open", () => {
    const { client } = make();
    client.start();
    last().open();
    vi.advanceTimersByTime(40_000);
    expect(last().texts()).toEqual([{ type: "ping" }, { type: "ping" }]);
    client.close();
    vi.advanceTimersByTime(40_000);
    expect(last().texts()).toHaveLength(2);
  });
});

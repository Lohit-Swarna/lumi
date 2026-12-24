import { afterEach, describe, expect, it, vi } from "vitest";
import {
  accountLabel, classifyNativeError, connectNativeSend, linkLabel, NATIVE_HOST, pair, parseHostReply, safeEngineUrl, sanitizePairState, UNPAIRED,
  type NativeSend, type PairState,
} from "../../src/shared/pairing";
import { resolveConn } from "../../src/shared/conn";
import { DEFAULT_SETTINGS } from "../../src/shared/settings";

const paired = { type: "paired", engine_url: "http://127.0.0.1:51234", token: "ext-key", account: { name: "Priya Shah", email: "priya@acme.com", picture: "" }, app_version: "4.0.0" };
const noSleep = () => Promise.resolve();

describe("host replies", () => {
  it("parses a pairing", () => {
    expect(parseHostReply(paired)).toEqual({
      type: "paired",
      engineUrl: "http://127.0.0.1:51234",
      token: "ext-key",
      account: { name: "Priya Shah", email: "priya@acme.com", picture: "" },
      appVersion: "4.0.0",
    });
    expect(parseHostReply({ ...paired, account: null })).toMatchObject({ type: "paired", account: null });
    expect(parseHostReply({ type: "starting" })).toEqual({ type: "starting" });
    expect(parseHostReply({ type: "not_running" })).toEqual({ type: "not_running" });
    expect(parseHostReply({ type: "error", message: "boom" })).toEqual({ type: "error", message: "boom" });
  });

  it("refuses anything but a loopback address, and incomplete or odd replies", () => {
    expect(parseHostReply({ ...paired, engine_url: "https://evil.example.com" }).type).toBe("error");
    expect(parseHostReply({ ...paired, engine_url: "http://192.168.1.5:8000" }).type).toBe("error");
    expect(parseHostReply({ ...paired, token: "" }).type).toBe("error");
    expect(parseHostReply("nope").type).toBe("error");
    expect(parseHostReply({ type: "hello" }).type).toBe("error");
    expect(safeEngineUrl("http://localhost:9000/")).toBe("http://localhost:9000");
    expect(safeEngineUrl("http://user:pw@127.0.0.1:9000")).toBe("");
    expect(safeEngineUrl("ws://127.0.0.1:9000")).toBe("");
  });

  it("tells a missing app from a closed one", () => {
    expect(classifyNativeError("Specified native messaging host not found.")).toBe("missing");
    expect(classifyNativeError("Access to the specified native messaging host is forbidden.")).toBe("missing");
    expect(classifyNativeError("Native host has exited.")).toBe("closed");
    expect(classifyNativeError("Error when communicating with the native messaging host.")).toBe("closed");
  });
});

describe("pairing", () => {
  it("pairs on the first answer with the contract request", async () => {
    const send = vi.fn<NativeSend>(async () => paired);
    const p = await pair(send, { sleep: noSleep, now: () => 42 });
    expect(send).toHaveBeenCalledWith(NATIVE_HOST, { type: "pair", version: 1 });
    expect(p).toEqual({ status: "paired", engineUrl: "http://127.0.0.1:51234", token: "ext-key", account: paired.account, appVersion: "4.0.0", checkedAt: 42 });
  });

  it("waits while the app is starting, then pairs", async () => {
    const replies: unknown[] = [{ type: "not_running" }, { type: "starting" }, { type: "starting" }, paired];
    const send = vi.fn<NativeSend>(async () => replies.shift());
    const progress: string[] = [];
    const p = await pair(send, { sleep: noSleep, onProgress: (s) => progress.push(s.status) });
    expect(p.status).toBe("paired");
    expect(send).toHaveBeenCalledTimes(4);
    expect(progress).toEqual(["starting", "starting", "starting"]);
  });

  it("gives up after the retries while the app never finishes starting", async () => {
    const send = vi.fn<NativeSend>(async () => ({ type: "starting" }));
    const p = await pair(send, { sleep: noSleep, attempts: 5 });
    expect(p.status).toBe("closed");
    expect(send).toHaveBeenCalledTimes(5);
  });

  it("stops at once when Lumi is not installed", async () => {
    const send = vi.fn<NativeSend>(async () => {
      throw new Error("Specified native messaging host not found.");
    });
    expect((await pair(send, { sleep: noSleep })).status).toBe("missing");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("retries a host that exits, then reports the app as closed", async () => {
    const send = vi.fn<NativeSend>(async () => {
      throw new Error("Native host has exited.");
    });
    expect((await pair(send, { sleep: noSleep })).status).toBe("closed");
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe("connectNative transport", () => {
  afterEach(() => {
    delete (globalThis as { chrome?: unknown }).chrome;
  });

  function fakePort(behaviour: "reply" | "missing" | "silent") {
    const msg = new Set<(m: unknown) => void>();
    const dis = new Set<() => void>();
    const runtime: { lastError?: { message: string }; connectNative: (h: string) => unknown } = {
      connectNative: (host: string) => ({
        name: host,
        onMessage: { addListener: (f: (m: unknown) => void) => msg.add(f) },
        onDisconnect: { addListener: (f: () => void) => dis.add(f) },
        disconnect: vi.fn(),
        postMessage: (m: unknown) => {
          queueMicrotask(() => {
            if (behaviour === "reply") {
              for (const f of msg) f({ ...paired, echo: m });
              for (const f of dis) f(); // the host exits after its reply
            } else if (behaviour === "missing") {
              runtime.lastError = { message: "Specified native messaging host not found." };
              for (const f of dis) f();
              runtime.lastError = undefined;
            }
          });
        },
      }),
    };
    (globalThis as { chrome?: unknown }).chrome = { runtime };
  }

  it("resolves with the first message and ignores the host exiting afterwards", async () => {
    fakePort("reply");
    const r = (await connectNativeSend(1000)("ai.lumi.desktop", { type: "pair", version: 1 })) as { echo: unknown };
    expect(r.echo).toEqual({ type: "pair", version: 1 });
  });

  it("rejects with Chrome's error when the host is missing, and times out when it never answers", async () => {
    fakePort("missing");
    await expect(connectNativeSend(1000)("ai.lumi.desktop", {})).rejects.toThrow("not found");
    fakePort("silent");
    await expect(connectNativeSend(20)("ai.lumi.desktop", {})).rejects.toThrow();
  });
});

describe("state and connection", () => {
  const ok: PairState = { status: "paired", engineUrl: "http://127.0.0.1:51234", token: "k", account: { name: "", email: "sam@acme.com", picture: "" }, appVersion: "", checkedAt: 1 };

  it("sanitises stored state", () => {
    expect(sanitizePairState(undefined)).toEqual(UNPAIRED);
    expect(sanitizePairState({ ...ok, engineUrl: "https://elsewhere.example" }).status).toBe("checking");
    expect(sanitizePairState(ok)).toEqual(ok);
  });

  it("uses the team address first, then the paired app, else nothing", () => {
    expect(resolveConn({ backendUrl: "https://lumi.acme.com", apiToken: "c" }, ok)).toEqual({ backendUrl: "https://lumi.acme.com", apiToken: "c", team: true });
    expect(resolveConn(DEFAULT_SETTINGS, ok)).toEqual({ backendUrl: "http://127.0.0.1:51234", apiToken: "k", team: false });
    expect(resolveConn(DEFAULT_SETTINGS, { ...ok, status: "closed" })).toBeNull();
  });

  it("words the connection plainly", () => {
    expect(linkLabel(ok, false).text).toBe("Connected to Lumi");
    expect(linkLabel({ ...ok, status: "starting" }, false).text).toBe("Lumi is starting\u2026");
    expect(linkLabel({ ...ok, status: "missing" }, false).text).toBe("Open Lumi on this computer");
    expect(linkLabel({ ...ok, status: "closed" }, false).text).toBe("Open Lumi on this computer");
    expect(linkLabel(ok, true).text).toBe("Connected to your team's Lumi");
    expect(accountLabel(ok.account)).toBe("sam@acme.com");
    expect(accountLabel({ name: "Sam Lee", email: "sam@acme.com", picture: "" })).toBe("Sam Lee");
    expect(accountLabel(null)).toBe("");
  });
});

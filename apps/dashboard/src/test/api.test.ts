import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, getToken, isDemo, isUnsupported, migrateStorage, THEME_KEY, TOKEN_KEY, UNAUTHORIZED_EVENT } from "../lib/api";
import { demoConfig, demoSubscribe, demoTimings, resetDemo } from "../lib/demo/server";
import type { LiveEvent } from "../lib/types";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("api client", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the stored token as a Bearer header", async () => {
    localStorage.setItem(TOKEN_KEY, "secret-123");
    fetchMock.mockResolvedValueOnce(jsonResponse([]));
    await api.meetings();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/meetings");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer secret-123");
  });

  it("omits the header without a token and for the auth status call", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([]));
    await api.meetings();
    expect((fetchMock.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBeUndefined();

    localStorage.setItem(TOKEN_KEY, "t");
    fetchMock.mockResolvedValueOnce(jsonResponse({ auth_required: true, password_login: true }));
    await api.authStatus();
    expect((fetchMock.mock.calls[1][1]?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("serialises JSON bodies for PUT /api/settings", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    await api.saveSettings({ audio: { vad_silence_ms: 900 } });
    const [, init] = fetchMock.mock.calls[0];
    expect(init?.method).toBe("PUT");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({ audio: { vad_silence_ms: 900 } });
  });

  it("emits the unauthorized event and throws ApiError(401) with the server detail", async () => {
    const onUnauthorized = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Invalid token" }, 401));
    const err = await api.meetings().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect((err as ApiError).message).toBe("Invalid token");
    expect(onUnauthorized).toHaveBeenCalledOnce();
    window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  });

  it("treats 404 and HTML answers as an unsupported endpoint", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Not Found" }, 404));
    expect(isUnsupported(await api.stats().catch((e: unknown) => e))).toBe(true);
    fetchMock.mockResolvedValueOnce(new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(isUnsupported(await api.stats().catch((e: unknown) => e))).toBe(true);
  });

  it("reports a network failure as status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const err = (await api.health().catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/Cannot reach/);
  });

  it("uses lumi.* keys and migrates the old meetmind.* token and theme once", () => {
    expect(TOKEN_KEY).toBe("lumi.token");
    expect(THEME_KEY).toBe("lumi.theme");
    localStorage.setItem("meetmind.token", "old-token");
    localStorage.setItem("meetmind.theme", "light");
    expect(getToken()).toBe("old-token");
    expect(localStorage.getItem("lumi.token")).toBe("old-token");
    expect(localStorage.getItem("lumi.theme")).toBe("light");
    expect(localStorage.getItem("meetmind.token")).toBeNull();
    expect(localStorage.getItem("meetmind.theme")).toBeNull();
    // a value already under the new key wins; the old key is still cleaned up
    localStorage.setItem("meetmind.token", "stale");
    migrateStorage();
    expect(getToken()).toBe("old-token");
    expect(localStorage.getItem("meetmind.token")).toBeNull();
  });

  it("calls the companion and setup endpoints of the contract", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([]));
    await api.detections(true);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/companion/detections?active=true");
    fetchMock.mockResolvedValueOnce(jsonResponse({ detection: {} }));
    await api.respondDetection("d 1", { action: "join", mode: "listen_local" });
    expect(fetchMock.mock.calls[1][0]).toBe("/api/companion/detections/d%201/respond");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ action: "join", mode: "listen_local" });
    // 202 Accepted without a body is fine
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));
    await expect(api.setupInstall({ profile: "light" })).resolves.toBeUndefined();
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ profile: "light" });
  });

  it("puts the token in export URLs", () => {
    localStorage.setItem(TOKEN_KEY, "a b");
    expect(api.exportUrl("m1", "srt")).toBe("/api/meetings/m1/export?format=srt&token=a+b");
  });
});

describe("demo mode", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    demoConfig.latency = 0;
    resetDemo();
    window.history.replaceState(null, "", "/?demo=1");
  });
  afterEach(() => {
    resetDemo();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/?demo=0");
    isDemo();
  });

  it("is enabled by ?demo=1 and remembered for the tab", () => {
    expect(isDemo()).toBe(true);
    window.history.replaceState(null, "", "/meetings");
    expect(isDemo()).toBe(true);
    window.history.replaceState(null, "", "/?demo=0");
    expect(isDemo()).toBe(false);
  });

  it("serves fixtures for every contract endpoint without touching the network", async () => {
    const meetings = await api.meetings();
    expect(meetings.length).toBeGreaterThan(3);
    const live = meetings.find((m) => m.status === "in_meeting")!;
    const detail = await api.meeting(live.id);
    expect(detail.segments.length).toBeGreaterThan(0);
    expect(detail.interactions.some((i) => i.status === "suggested")).toBe(true);
    const stats = await api.stats();
    expect(stats.last_7_days).toHaveLength(7);
    expect((await api.searches()).length).toBeGreaterThan(0);
    expect((await api.sources())[0].times_cited).toBeGreaterThan(0);
    expect((await api.activity({ meeting_id: live.id })).every((a) => a.meeting_id === live.id)).toBe(true);
    expect((await api.models()).whisper.options).toContain("small");
    expect((await api.health()).llm?.ok).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deep-merges settings and approves suggestions", async () => {
    const s = await api.saveSettings({ audio: { vad_silence_ms: 950 } });
    expect(s.audio.vad_silence_ms).toBe(950);
    expect(s.audio.vad_engine).toBe("silero");
    const meetings = await api.meetings();
    const live = meetings.find((m) => m.status === "in_meeting")!;
    const sug = (await api.meeting(live.id)).interactions.find((i) => i.status === "suggested")!;
    const r = await api.approve(live.id, sug.id, { chat: true, voice: false });
    expect(r.status).toBe("approved");
  });

  it("serves companion detections and answers a pending one", async () => {
    const all = await api.detections();
    const pending = await api.detections(true);
    expect(all.length).toBeGreaterThan(pending.length);
    expect(pending.every((d) => d.decision === "ask" && d.status === "pending")).toBe(true);
    const r = await api.respondDetection(pending[0].id, { action: "join" });
    expect(r.detection.status).toBe("joined");
    expect(r.meeting?.mode).toBe("local");
    expect(r.stream_url).toContain(r.meeting!.id);
    expect(await api.detections(true)).toHaveLength(pending.length - 1);
    expect((await api.meetings()).some((m) => m.id === r.meeting!.id)).toBe(true);
  });

  it("decides new detections from the companion settings (per-app override, pause)", async () => {
    await api.saveSettings({ companion: { join_policy: "auto", apps: { zoom: "quiet" } } });
    const post = (app: string, title: string) => import("../lib/demo/server").then((m) => m.demoRequest("POST", "/api/companion/detections", { source: "desktop", app, title })) as Promise<{ decision: string; id: string }>;
    expect((await post("teams", "A")).decision).toBe("join");
    expect((await post("zoom", "B")).decision).toBe("quiet");
    expect((await post("slack", "C")).decision).toBe("ignore"); // demo settings: Slack is "never"
    const again = await post("teams", "A");
    expect((await post("teams", "A")).id).toBe(again.id); // duplicate within 10 minutes
    await api.saveSettings({ companion: { snooze_until: new Date(Date.now() + 60_000).toISOString() } });
    expect((await post("teams", "D")).decision).toBe("ignore");
  });

  it("emits meeting_detected to subscribers and reports setup progress until ready", async () => {
    vi.useFakeTimers();
    try {
      window.history.replaceState(null, "", "/?demo=1&setup=1");
      resetDemo();
      const events: LiveEvent[] = [];
      const off = demoSubscribe("*", (e) => events.push(e));
      await vi.advanceTimersByTimeAsync(demoTimings.incomingDetectionMs + 10);
      expect(events.some((e) => e.type === "meeting_detected" && e.data.decision === "ask")).toBe(true);

      const status = await api.setupStatus();
      expect(status.ready).toBe(false);
      expect(status.components.some((c) => c.status === "missing")).toBe(true);
      await api.setupInstall();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(events.filter((e) => e.type === "setup_progress").length).toBeGreaterThan(5);
      const done = events.find((e) => e.type === "setup_done");
      expect(done?.data).toEqual({ ready: true });
      expect((await api.setupStatus()).ready).toBe(true);
      off();
    } finally {
      vi.useRealTimers();
      sessionStorage.removeItem("lumi.demo.setup");
    }
  });

  it("answers 404 for unknown meetings", async () => {
    const err = await api.meeting("nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, isDemo, isUnsupported, TOKEN_KEY, UNAUTHORIZED_EVENT } from "../lib/api";
import { demoConfig, resetDemo } from "../lib/demo/server";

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

  it("answers 404 for unknown meetings", async () => {
    const err = await api.meeting("nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });
});

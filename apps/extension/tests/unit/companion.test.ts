import { describe, expect, it, vi } from "vitest";
import { listDetections, reportDetection, respondDetection, wsUrlFor } from "../../src/shared/backend";
import { answered, badgeFor, isPromptLive, makePrompt, planFor, promptCopy, stillPending } from "../../src/shared/companion";
import { DEFAULT_SETTINGS, migrateSettings, migrateStoredSettings } from "../../src/shared/settings";
import type { Detection } from "../../src/shared/types";

const NOW = Date.parse("2026-12-23T15:00:00Z");
const det = (patch: Partial<Detection> = {}): Detection => ({
  id: "d1",
  app: "google_meet",
  title: "Quarterly planning",
  url: "https://meet.google.com/abc-defg-hij",
  decision: "ask",
  reason: "Your default: always ask",
  expires_at: new Date(NOW + 45_000).toISOString(),
  ...patch,
});

describe("join decisions in the extension", () => {
  it("ask: prompt while unexpired and unanswered", () => {
    expect(planFor(det(), { consented: false, now: NOW })).toBe("prompt");
    expect(planFor(det(), { consented: true, now: NOW })).toBe("prompt");
    expect(planFor(det(), { consented: false, now: NOW + 60_000 })).toBe("none");
  });

  it("join / quiet: start only with consent already given for this meeting, otherwise prompt", () => {
    expect(planFor(det({ decision: "join" }), { consented: true, now: NOW })).toBe("autostart");
    expect(planFor(det({ decision: "quiet" }), { consented: true, now: NOW })).toBe("autostart");
    expect(planFor(det({ decision: "join" }), { consented: false, now: NOW })).toBe("prompt");
    expect(planFor(det({ decision: "quiet" }), { consented: false, now: NOW })).toBe("prompt");
  });

  it("ignore, or answered elsewhere (desktop app, dashboard): nothing", () => {
    expect(planFor(det({ decision: "ignore" }), { consented: true, now: NOW })).toBe("none");
    expect(planFor(det({ status: "joined" }), { consented: false, now: NOW })).toBe("none");
    expect(planFor(det({ decision: "join", meeting_id: "m1" }), { consented: true, now: NOW })).toBe("none");
    expect(answered(det({ status: "pending" }))).toBe(false);
    expect(answered(det({ status: "declined" }))).toBe(true);
  });

  it("finds still-pending detections in a list", () => {
    expect(stillPending([det()], "d1", NOW)).toBe(true);
    expect(stillPending([det({ status: "declined" })], "d1", NOW)).toBe(false);
    expect(stillPending([], "d1", NOW)).toBe(false);
  });

  it("builds prompts that expire with the detection (join prompts stay up longer)", () => {
    const p = makePrompt(7, "abc-defg-hij", "Tab title", det({ title: "" }), NOW);
    expect(p).toMatchObject({ tabId: 7, detectionId: "d1", meetingCode: "abc-defg-hij", title: "Tab title", decision: "ask", expiresAt: NOW + 45_000 });
    expect(isPromptLive(p, NOW + 44_000)).toBe(true);
    expect(isPromptLive(p, NOW + 46_000)).toBe(false);
    expect(isPromptLive(undefined, NOW)).toBe(false);
    const j = makePrompt(7, "abc-defg-hij", "", det({ decision: "join", expires_at: undefined }), NOW);
    expect(j.expiresAt).toBeGreaterThanOrEqual(NOW + 5 * 60_000);
    expect(promptCopy(j).join).toBe("Join");
    expect(promptCopy({ decision: "quiet" }).join).toBe("Join quietly");
    expect(promptCopy({ decision: "ask" }).title).toBe("Hey, can I join in?");
  });

  it("toolbar badge: REC, then ? while asking, then MEET", () => {
    expect(badgeFor({ recording: true, prompt: true, inCall: true }).text).toBe("REC");
    expect(badgeFor({ recording: false, prompt: true, inCall: true }).text).toBe("?");
    expect(badgeFor({ recording: false, prompt: false, inCall: true }).text).toBe("MEET");
    expect(badgeFor({ recording: false, prompt: false, inCall: false }).text).toBe("");
  });
});

describe("companion endpoints", () => {
  const conn = { backendUrl: "http://localhost:8000", apiToken: "tok" };
  const calls: { url: string; init: RequestInit }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const path = new URL(String(url)).pathname;
    if (path === "/api/companion/detections" && init.method === "POST") return new Response(JSON.stringify(det()), { status: 200, headers: { "Content-Type": "application/json" } });
    if (path === "/api/companion/detections") return new Response(JSON.stringify([det()]), { status: 200, headers: { "Content-Type": "application/json" } });
    if (path.endsWith("/respond")) return new Response(JSON.stringify({ detection: det({ status: "joined" }), meeting: { id: "m9" }, stream_url: "/api/extension/sessions/m9/stream" }), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;

  it("reports a Meet call with source extension and the bearer token", async () => {
    const d = await reportDetection(conn, { source: "extension", app: "google_meet", url: "https://meet.google.com/abc-defg-hij", title: "Quarterly planning" }, f);
    expect(d.decision).toBe("ask");
    expect(calls[0].url).toBe("http://localhost:8000/api/companion/detections");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ source: "extension", app: "google_meet", url: "https://meet.google.com/abc-defg-hij", title: "Quarterly planning" });
    expect(new Headers(calls[0].init.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("lists and answers detections", async () => {
    expect(await listDetections(conn, true, f)).toHaveLength(1);
    expect(calls.at(-1)!.url).toBe("http://localhost:8000/api/companion/detections?active=true");
    const r = await respondDetection(conn, "d 1", { action: "join", mode: "listen_local" }, f);
    expect(calls.at(-1)!.url).toBe("http://localhost:8000/api/companion/detections/d%201/respond");
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ action: "join", mode: "listen_local" });
    expect(r.meeting?.id).toBe("m9");
  });

  it("resolves the stream_url of a join against the backend only", () => {
    expect(wsUrlFor(conn, "/api/extension/sessions/m9/stream")).toBe("ws://localhost:8000/api/extension/sessions/m9/stream?token=tok");
    expect(wsUrlFor({ backendUrl: "https://lumi.example.com", apiToken: "" }, "wss://lumi.example.com/api/x/stream")).toBe("wss://lumi.example.com/api/x/stream");
    expect(wsUrlFor(conn, "ws://evil.example.com/steal")).toBeNull();
  });
});

describe("settings migration from MeetMind", () => {
  it("renames the old default assistant name, keeps a custom one", async () => {
    expect(DEFAULT_SETTINGS.botName).toBe("Lumi");
    expect(migrateSettings({ botName: "Nova", theme: "dark" })).toEqual({ botName: "Lumi", theme: "dark" });
    expect(migrateSettings({ botName: "Ada" })).toBeNull();
    expect(migrateSettings(undefined)).toBeNull();
    const data: Record<string, unknown> = { settings: { botName: "Nova", apiToken: "t" } };
    const area = { get: vi.fn(async () => structuredClone(data)), set: vi.fn(async (x: Record<string, unknown>) => Object.assign(data, x)) } as unknown as chrome.storage.StorageArea;
    expect(await migrateStoredSettings(area)).toBe(true);
    expect(data.settings).toEqual({ botName: "Lumi", apiToken: "t" });
    expect(await migrateStoredSettings(area)).toBe(false);
  });
});

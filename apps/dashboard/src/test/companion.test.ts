import { describe, expect, it } from "vitest";
import {
  applyDetectionEvent,
  applySetupEvent,
  decide,
  detectionOutcome,
  effectivePolicy,
  isPending,
  isSnoozed,
  maskIcsUrl,
  setupProgress,
  snoozeUntil,
  validateIcsUrl,
} from "../lib/companion";
import { DEFAULT_COMPANION, DEFAULT_SETTINGS, withDefaults } from "../lib/defaults";
import { diff } from "../lib/settings";
import type { CompanionSettings, Detection, LiveEvent, SetupStatus } from "../lib/types";

const NOW = Date.parse("2026-12-23T15:00:00Z");
const c = (patch: Partial<CompanionSettings> = {}): CompanionSettings => ({ ...structuredClone(DEFAULT_COMPANION), ...patch });
const det = (id: string, patch: Partial<Detection> = {}): Detection => ({
  id,
  app: "google_meet",
  title: "Sync",
  url: "https://meet.google.com/abc-defg-hij",
  decision: "ask",
  reason: "",
  expires_at: new Date(NOW + 45_000).toISOString(),
  created_at: new Date(NOW).toISOString(),
  ...patch,
});

describe("join policy", () => {
  it("defaults to asking, with Lumi as the assistant name", () => {
    expect(DEFAULT_SETTINGS.companion.join_policy).toBe("ask");
    expect(DEFAULT_SETTINGS.assistant.bot_name).toBe("Lumi");
    expect(decide(c(), "zoom", { now: NOW })).toEqual({ decision: "ask", reason: "Your default: always ask" });
  });

  it("maps each global policy to a decision", () => {
    expect(decide(c({ join_policy: "auto" }), "teams", { now: NOW }).decision).toBe("join");
    expect(decide(c({ join_policy: "quiet" }), "teams", { now: NOW }).decision).toBe("quiet");
    expect(decide(c({ join_policy: "never" }), "teams", { now: NOW }).decision).toBe("ignore");
    expect(decide(c({ join_policy: "calendar" }), "teams", { now: NOW, onCalendar: true })).toEqual({ decision: "join", reason: "On your calendar" });
    expect(decide(c({ join_policy: "calendar" }), "teams", { now: NOW }).decision).toBe("ask");
  });

  it("per-app overrides win over the global policy; inherit falls back", () => {
    const s = c({ join_policy: "auto", apps: { ...DEFAULT_COMPANION.apps, slack: "never", zoom: "quiet" } });
    expect(effectivePolicy(s, "slack", NOW)).toBe("never");
    expect(effectivePolicy(s, "zoom", NOW)).toBe("quiet");
    expect(effectivePolicy(s, "google_meet", NOW)).toBe("auto");
    expect(decide(s, "slack", { now: NOW }).reason).toBe("Your setting for Slack huddles: never join");
    // an app the settings don't list uses the "other" override
    expect(effectivePolicy(c({ apps: { ...DEFAULT_COMPANION.apps, other: "never" } }), "whereby", NOW)).toBe("never");
  });

  it("a pause wins over everything until it runs out", () => {
    const s = c({ join_policy: "auto", snooze_until: new Date(NOW + 60_000).toISOString() });
    expect(isSnoozed(s, NOW)).toBe(true);
    expect(decide(s, "teams", { now: NOW })).toEqual({ decision: "ignore", reason: "Paused" });
    expect(isSnoozed(s, NOW + 120_000)).toBe(false);
    expect(decide(s, "teams", { now: NOW + 120_000 }).decision).toBe("join");
    expect(isSnoozed(c({ snooze_until: "not a date" }), NOW)).toBe(false);
  });

  it("pause presets: one hour, or tomorrow at 08:00 local time", () => {
    expect(Date.parse(snoozeUntil("1h", NOW)) - NOW).toBe(3600_000);
    const t = new Date(snoozeUntil("tomorrow", NOW));
    expect(t.getHours()).toBe(8);
    expect(t.getMinutes()).toBe(0);
    expect(t.getTime()).toBeGreaterThan(NOW);
    expect(t.getTime() - NOW).toBeLessThanOrEqual(2 * 86_400_000);
  });
});

describe("calendar links", () => {
  it("accepts https and rewrites webcal", () => {
    expect(validateIcsUrl(" https://calendar.example.com/ical/x/basic.ics ")).toEqual({ url: "https://calendar.example.com/ical/x/basic.ics" });
    expect(validateIcsUrl("webcal://p01-caldav.icloud.com/published/2/abc")).toEqual({ url: "https://p01-caldav.icloud.com/published/2/abc" });
  });
  it("rejects http, junk, credentials and duplicates", () => {
    expect(validateIcsUrl("http://calendar.example.com/a.ics")).toHaveProperty("error");
    expect(validateIcsUrl("not a link")).toHaveProperty("error");
    expect(validateIcsUrl("")).toHaveProperty("error");
    expect(validateIcsUrl("https://user:pw@calendar.example.com/a.ics")).toHaveProperty("error");
    expect(validateIcsUrl("https://calendar.example.com/a.ics", ["https://calendar.example.com/a.ics"])).toEqual({ error: "This calendar is already added." });
  });
  it("masks the secret part of a link", () => {
    const m = maskIcsUrl("https://calendar.google.com/calendar/ical/me%40x.example/private-5f2c9a1b2c3d4e/basic.ics");
    expect(m.startsWith("calendar.google.com/…")).toBe(true);
    expect(m).not.toContain("private-5f2c9a1b2c3d4e");
  });
});

describe("detections", () => {
  it("pending means an unanswered, unexpired ask", () => {
    expect(isPending(det("a"), NOW)).toBe(true);
    expect(isPending(det("a", { status: "joined" }), NOW)).toBe(false);
    expect(isPending(det("a", { decision: "join" }), NOW)).toBe(false);
    expect(isPending(det("a"), NOW + 60_000)).toBe(false);
    expect(detectionOutcome(det("a"), NOW + 60_000).label).toBe("No answer");
    expect(detectionOutcome(det("a", { decision: "quiet" }), NOW).label).toBe("Joined quietly");
  });

  it("meeting_detected adds newest first; detection_updated merges by id", () => {
    const older = det("old", { created_at: new Date(NOW - 60_000).toISOString() });
    let list = applyDetectionEvent([older], { type: "meeting_detected", meeting_id: "", data: det("new") });
    expect(list.map((d) => d.id)).toEqual(["new", "old"]);
    list = applyDetectionEvent(list, { type: "detection_updated", meeting_id: "", data: { ...det("new"), status: "joined", meeting_id: "m9" } });
    expect(list[0]).toMatchObject({ id: "new", status: "joined", meeting_id: "m9" });
    expect(list).toHaveLength(2);
    // a duplicate meeting_detected does not add a second row
    expect(applyDetectionEvent(list, { type: "meeting_detected", meeting_id: "", data: det("new") })).toHaveLength(2);
    // updates for unknown ids and unrelated events are ignored
    expect(applyDetectionEvent(list, { type: "detection_updated", meeting_id: "", data: det("zzz") })).toBe(list);
    expect(applyDetectionEvent(list, { type: "ping", meeting_id: "", data: null })).toBe(list);
  });

  it("caps the list", () => {
    let list: Detection[] = [];
    for (let i = 0; i < 30; i++) list = applyDetectionEvent(list, { type: "meeting_detected", meeting_id: "", data: det(`d${i}`, { created_at: new Date(NOW + i).toISOString() }) }, 20);
    expect(list).toHaveLength(20);
    expect(list[0].id).toBe("d29");
  });
});

describe("setup", () => {
  const status = (): SetupStatus => ({
    ready: false,
    profile: "standard",
    disk_free_bytes: 10e9,
    components: [
      { id: "llm", name: "Language model", description: "", size_bytes: 1000, status: "missing", downloaded_bytes: 0 },
      { id: "whisper", name: "Speech recognition", description: "", size_bytes: 500, status: "ready", downloaded_bytes: 500 },
    ],
  });
  const ev = (data: LiveEvent["data"], type: "setup_progress" | "setup_done" = "setup_progress") => ({ type, meeting_id: "", data }) as LiveEvent;

  it("tracks progress from setup_progress events", () => {
    let s = status();
    expect(setupProgress(s)).toMatchObject({ total: 1500, done: 500, pct: 33, active: false });
    expect(setupProgress(s).remaining.map((c) => c.id)).toEqual(["llm"]);
    s = applySetupEvent(s, ev({ ...s.components[0], status: "downloading", downloaded_bytes: 400 }))!;
    expect(setupProgress(s)).toMatchObject({ done: 900, pct: 60, active: true });
    s = applySetupEvent(s, ev({ ...s.components[0], status: "error", downloaded_bytes: 400, error: "Network error" }))!;
    expect(setupProgress(s).failed.map((c) => c.id)).toEqual(["llm"]);
    expect(s.ready).toBe(false);
  });

  it("setup_done marks everything ready", () => {
    const s = applySetupEvent(status(), ev({ ready: true }, "setup_done"))!;
    expect(s.ready).toBe(true);
    expect(setupProgress(s).pct).toBe(100);
    expect(applySetupEvent(undefined, ev({ ready: true }, "setup_done"))).toBeUndefined();
  });
});

describe("settings defaults", () => {
  it("fills in companion for older servers and only diffs what the user changed", () => {
    const { companion: _drop, ...old } = structuredClone(DEFAULT_SETTINGS);
    const saved = withDefaults(old);
    expect(saved.companion).toEqual(DEFAULT_COMPANION);
    const edited = { ...saved, companion: { ...saved.companion, join_policy: "quiet" as const, apps: { ...saved.companion.apps, zoom: "never" as const } } };
    expect(diff(saved, edited)).toEqual({ companion: { join_policy: "quiet", apps: { zoom: "never" } } });
    // a pause set to null is a real change too
    const paused = withDefaults({ ...saved, companion: { ...saved.companion, snooze_until: "2026-12-24T08:00:00Z" } });
    expect(diff(paused, { ...paused, companion: { ...paused.companion, snooze_until: null } })).toEqual({ companion: { snooze_until: null } });
  });
});

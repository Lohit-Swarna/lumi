import { describe, expect, it } from "vitest";
import { answerHtml, citedSources } from "./answers";
import { formatBytes, formatElapsed, formatEta } from "./format";
import { appPatch, effectivePolicy, parseIcsUrls, policyLabel, policyPatch, policySummary, POLICY_CARDS, APP_ROWS } from "./policy";
import { countdown, keyAction, meetingName, promptMenu, promptSubtitle } from "./prompt";
import { componentLabel, eta, friendlyError, initialSetup, rate, reduce, totals, visibleComponents, type SetupState } from "./setup";
import { friendly, headline, overall, parseRoute, type ServicesStatus } from "./shell";
import type { CompanionSettings, Prompt, SetupComponent, SetupStatus } from "./types";

const prompt = (over: Partial<Prompt> = {}): Prompt => ({
  detection: { id: "d1", app: "google_meet", title: "Weekly sync", url: null, decision: "ask", reason: null, expires_at: null },
  app_label: "Google Meet",
  shown_at_ms: 1_000_000,
  deadline_ms: 1_045_000,
  timeout_s: 45,
  ...over,
});

describe("prompt countdown", () => {
  it("counts down from the full timeout", () => {
    const c = countdown(prompt(), 1_000_000);
    expect(c).toEqual({ secondsLeft: 45, fraction: 1, expired: false });
  });
  it("is halfway after half the time and rounds seconds up", () => {
    const c = countdown(prompt(), 1_022_500);
    expect(c.fraction).toBeCloseTo(0.5);
    expect(c.secondsLeft).toBe(23);
  });
  it("uses the app clock (skew) and expires quietly", () => {
    // the browser clock is 2 s behind the app's
    expect(countdown(prompt(), 1_043_500, 2000).expired).toBe(true);
    expect(countdown(prompt(), 1_043_500, 0).secondsLeft).toBe(2);
    const done = countdown(prompt(), 2_000_000);
    expect(done).toEqual({ secondsLeft: 0, fraction: 0, expired: true });
  });
  it("never divides by zero", () => {
    expect(countdown(prompt({ deadline_ms: 1_000_000 }), 999_000).fraction).toBe(1);
  });
  it("offers the dropdown choices with the app name", () => {
    const m = promptMenu("Zoom");
    expect(m.map((x) => x.label)).toEqual(["Always join Zoom calls", "Never join Zoom calls", "Pause for 1 hour"]);
    expect(m[0].action).toEqual({ kind: "respond", action: "always_app" });
    expect(m[2].action).toEqual({ kind: "respond", action: "snooze", snooze_minutes: 60 });
    expect(promptMenu("a call")[0].label).toBe("Always join these calls");
  });
  it("maps keys and builds the subtitle", () => {
    expect(keyAction("Enter")).toEqual({ kind: "respond", action: "join" });
    expect(keyAction("Escape")).toEqual({ kind: "respond", action: "decline" });
    expect(keyAction("a")).toBeNull();
    expect(promptSubtitle(prompt())).toBe("Google Meet \u00b7 Weekly sync");
    expect(promptSubtitle(prompt({ detection: { ...prompt().detection, title: " " } }))).toBe("Google Meet");
    // a bare Meet code reads better as the link
    expect(meetingName("abc-defg-hij", "https://meet.google.com/abc-defg-hij")).toBe("meet.google.com/abc-defg-hij");
    expect(meetingName("", null)).toBe("");
  });
});

const settings = (over: Partial<CompanionSettings> = {}): CompanionSettings => ({
  join_policy: "ask",
  join_mode: "listen_local",
  apps: { google_meet: "inherit", teams: "inherit", zoom: "never", webex: "inherit", slack: "quiet", other: "inherit" },
  snooze_until: null,
  ask_timeout_s: 45,
  remind_consent: true,
  calendar_ics_urls: [],
  show_companion: true,
  launch_at_login: true,
  ...over,
});

describe("policy UI mapping", () => {
  it("shows the five permission levels of the contract in order", () => {
    expect(POLICY_CARDS.map((c) => c.value)).toEqual(["ask", "auto", "calendar", "quiet", "never"]);
    expect(policyLabel("calendar")).toBe("Join meetings on my calendar, ask for the rest");
    expect(APP_ROWS.map((r) => r.key)).toEqual(["google_meet", "teams", "zoom", "webex", "slack", "other"]);
  });
  it("resolves per-app overrides", () => {
    const s = settings();
    expect(effectivePolicy(s, "google_meet")).toBe("ask");
    expect(effectivePolicy(s, "zoom")).toBe("never");
    expect(effectivePolicy({ ...s, join_policy: "auto" }, "teams")).toBe("auto");
    expect(effectivePolicy(s, "slack")).toBe("quiet");
  });
  it("builds partial settings patches", () => {
    expect(policyPatch("quiet")).toEqual({ join_policy: "quiet" });
    expect(appPatch("teams", "auto")).toEqual({ apps: { teams: "auto" } });
  });
  it("parses calendar links", () => {
    const r = parseIcsUrls("webcal://example.com/a.ics\n https://cal.example.org/b.ics https://cal.example.org/b.ics\nnot a url");
    expect(r.urls).toEqual(["https://example.com/a.ics", "https://cal.example.org/b.ics"]);
    expect(r.errors).toEqual(["not", "a", "url"]);
    expect(parseIcsUrls("").urls).toEqual([]);
    expect(parseIcsUrls("ftp://x/y.ics").errors.length).toBe(1);
  });
  it("summarises the policy for the panel", () => {
    expect(policySummary(settings())).toBe("I ask before I join a meeting.");
    expect(policySummary(settings({ join_policy: "never" }))).toBe("I don't join meetings.");
  });
});

const comp = (id: string, size: number, got: number, status: SetupComponent["status"]): SetupComponent => ({
  id,
  name: id,
  description: "",
  size_bytes: size,
  downloaded_bytes: got,
  status,
});

const status = (components: SetupComponent[], ready = false): SetupStatus => ({ ready, profile: "standard", disk_free_bytes: 50e9, components });

describe("onboarding progress reducer", () => {
  it("starts from the status and orders the big components first", () => {
    const s = reduce(initialSetup, { type: "status", status: status([comp("vad", 2e6, 0, "missing"), comp("llm", 2.5e9, 0, "missing"), comp("whisper", 5e8, 0, "missing")]) });
    expect(s.order).toEqual(["llm", "whisper", "vad"]);
    expect(s.phase).toBe("idle");
    expect(totals(s).percent).toBe(0);
  });
  it("weights progress by bytes and computes speed and ETA", () => {
    let s: SetupState = reduce(initialSetup, { type: "status", status: status([comp("llm", 1000, 0, "queued"), comp("vad", 1000, 0, "queued")]) });
    expect(s.phase).toBe("downloading");
    s = reduce(s, { type: "progress", component: comp("llm", 1000, 100, "downloading"), at: 0 });
    s = reduce(s, { type: "progress", component: comp("llm", 1000, 500, "downloading"), at: 2000 });
    expect(totals(s)).toEqual({ downloaded: 500, total: 2000, percent: 25 });
    expect(rate(s)).toBeCloseTo(200); // 400 bytes in 2 s
    expect(eta(s)).toBeCloseTo(7.5);
    s = reduce(s, { type: "progress", component: comp("llm", 1000, 1000, "ready"), at: 3000 });
    s = reduce(s, { type: "progress", component: comp("vad", 1000, 1000, "ready"), at: 3500 });
    expect(s.phase).toBe("done");
    expect(totals(s).percent).toBe(100);
  });
  it("pauses, survives late events and resumes", () => {
    let s = reduce(initialSetup, { type: "status", status: status([comp("llm", 1000, 300, "downloading")]) });
    s = reduce(s, { type: "paused" });
    expect(s.phase).toBe("paused");
    // the engine reports the cancelled component as missing afterwards: still paused
    s = reduce(s, { type: "progress", component: comp("llm", 1000, 300, "missing"), at: 10 });
    expect(s.phase).toBe("paused");
    s = reduce(s, { type: "started" });
    expect(s.phase).toBe("downloading");
    s = reduce(s, { type: "progress", component: comp("llm", 1000, 400, "downloading"), at: 20 });
    expect(s.phase).toBe("downloading");
  });
  it("resumes after a restart from a status with partial downloads", () => {
    const s = reduce(initialSetup, { type: "status", status: status([comp("llm", 1000, 600, "missing"), comp("vad", 10, 10, "ready")]) });
    expect(s.phase).toBe("idle");
    expect(totals(s).percent).toBe(60);
  });
  it("reports errors and recovers", () => {
    let s = reduce(initialSetup, { type: "status", status: status([comp("llm", 1000, 0, "downloading")]) });
    s = reduce(s, { type: "progress", component: { ...comp("llm", 1000, 10, "error"), error: "disk full" }, at: 1 });
    expect(s.phase).toBe("error");
    expect(s.error).toBe("disk full");
    s = reduce(s, { type: "started" });
    expect(s.error).toBeNull();
    expect(reduce(s, { type: "done", ready: true }).phase).toBe("done");
  });
  it("hides bundled components and explains errors without file names", () => {
    const s = reduce(initialSetup, { type: "status", status: status([comp("llm", 2.5e9, 0, "error"), comp("runtime", 30_840, 30_840, "ready"), comp("vad", 0, 0, "ready")]) });
    expect(visibleComponents(s).map((c) => c.id)).toEqual(["llm"]);
    const msg = friendlyError("Qwen3-4B-Q4_K_M.gguf: download failed (a proxy refused the connection); check MA_MODEL_MIRROR");
    expect(msg).toBe("I couldn't reach the download server. Check your internet connection and try again.");
    expect(msg).not.toMatch(/qwen|gguf|MA_/i);
    expect(friendlyError("No space left on device")).toBe("There isn't enough free disk space.");
    expect(friendlyError("sha256 mismatch")).toBe("A download was damaged. Try again.");
    expect(friendlyError(null)).toBe("The download did not finish.");
  });
  it("never shows model names", () => {
    for (const id of ["llm", "whisper", "embedding", "voice", "vad", "runtime"]) {
      const l = componentLabel(id);
      expect(`${l.name} ${l.detail}`).not.toMatch(/qwen|whisper|llama|piper|nomic|silero|onnx|gguf/i);
    }
  });
});

describe("shell", () => {
  const st = (over: Partial<ServicesStatus> = {}): ServicesStatus => ({
    backend_url: "http://127.0.0.1:8000",
    backend_mode: "sidecar",
    llm_runtime: "builtin",
    backend: { up: false, ok: false, version: null, llm_backend: null, llm_model: null, llm_error: null, search_ok: null, error: null },
    sidecar: { state: "starting", pid: 1, restarts: 0, last_error: null, log_file: null },
    checked_at_ms: 1,
    ...over,
  });
  it("routes", () => {
    expect(parseRoute("")).toEqual({ view: "status" });
    expect(parseRoute("#/settings/joining")).toEqual({ view: "settings", section: "joining" });
    expect(parseRoute("#/settings/nope")).toEqual({ view: "settings", section: "general" });
    expect(parseRoute("#/settings")).toEqual({ view: "settings", section: "general" });
  });
  it("headlines never name the technology", () => {
    expect(overall(st())).toBe("starting");
    const up = st({ backend: { ...st().backend, up: true, ok: false, llm_error: "model qwen3:4b not pulled" } });
    expect(overall(up)).toBe("attention");
    const h = headline(up, true);
    expect(h.detail).not.toMatch(/qwen|ollama|llama/i);
    expect(headline(up, false).title).toBe("Setup isn't finished");
    expect(friendly("connection refused")).toBe("The language model isn't running yet.");
  });
});

describe("formatting", () => {
  it("formats bytes, time and ETA", () => {
    expect(formatBytes(2_497_000_000)).toBe("2.5 GB");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatElapsed(754_000)).toBe("12:34");
    expect(formatElapsed(3_723_000)).toBe("1:02:03");
    expect(formatEta(30)).toBe("less than a minute left");
    expect(formatEta(600)).toBe("about 10 min left");
    expect(formatEta(null)).toBe("");
  });
  it("renders citations safely", () => {
    const a = { id: 1, answer: "Revenue grew <b>12%</b> [1].\nMy take: good.", sources: [{ index: 1, url: "https://ex.com/a" }, { index: 2, url: "https://other.org" }] };
    const html = answerHtml(a);
    expect(html).toContain("&lt;b&gt;12%&lt;/b&gt;");
    expect(html).toContain('<sup class="cite">1</sup>');
    expect(html).toContain("<em>My take:</em>");
    expect(citedSources(a).map((s) => s.index)).toEqual([1]);
  });
});

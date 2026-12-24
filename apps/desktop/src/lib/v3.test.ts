import { describe, expect, it } from "vitest";
import { APPROVAL_CHOICES, approvalKey, approvalText, isDecision, shortQuestion } from "./approval";
import {
  GUEST_MODES,
  calendarEvents,
  eventChoiceOptions,
  eventChoicePath,
  formatEventTime,
  isEventChoice,
  meetingSettings,
  parseDomains,
  parseNames,
  patches,
} from "./meetings";
import { DEFAULT_JOIN_MODE, JOIN_MODES, joinModeLabel } from "./policy";
import { countdown, promptNotes } from "./prompt";
import { SECTIONS, parseRoute } from "./shell";
import type { Prompt } from "./types";

describe("join mode (v3)", () => {
  it("defaults to automatic, listed first, with the contract's values", () => {
    expect(DEFAULT_JOIN_MODE).toBe("auto");
    expect(JOIN_MODES.map((m) => m.value)).toEqual(["auto", "participant_bot", "listen_local"]);
    expect(JOIN_MODES[0].title).toBe("Automatic");
    expect(JOIN_MODES[0].detail).toBe("Join as a participant when it can, otherwise listen on this computer.");
    expect(joinModeLabel("listen_local")).toBe("Listen on this computer");
    expect(joinModeLabel(undefined)).toBe("Automatic");
  });
});

const prompt = (over: Partial<Prompt["detection"]> = {}): Prompt => ({
  detection: { id: "d1", app: "google_meet", title: "Weekly sync", url: null, decision: "ask", reason: null, expires_at: null, ...over },
  app_label: "Google Meet",
  shown_at_ms: 0,
  deadline_ms: 45_000,
  timeout_s: 45,
});

describe("join bubble notes", () => {
  it("reminds about consent when asked to", () => {
    expect(promptNotes(prompt(), true)).toEqual(["Make sure everyone's OK with being transcribed."]);
    expect(promptNotes(prompt(), false)).toEqual([]);
  });
  it("says when the invite has outside guests", () => {
    expect(promptNotes(prompt({ has_guests: true }), true)).toEqual([
      "Outside guests are on the invite",
      "Make sure everyone's OK with being transcribed.",
    ]);
    expect(promptNotes(prompt({ has_guests: false }), false)).toEqual([]);
  });
});

describe("web search approval bubble", () => {
  const a = { asker: "Priya", question: "What's the capacity of the Lisbon venue?", query: "Lisbon venue capacity" };
  it("offers the four answers of the contract in order", () => {
    expect(APPROVAL_CHOICES.map((c) => c.decision)).toEqual(["once", "meeting", "always", "deny"]);
    expect(APPROVAL_CHOICES.map((c) => c.label)).toEqual(["Allow once", "This meeting", "Always", "Don't"]);
    expect(isDecision("meeting")).toBe(true);
    expect(isDecision("sometimes")).toBe(false);
  });
  it("words the question", () => {
    const t = approvalText(a);
    expect(t.full).toBe("Priya asked: \u201cWhat's the capacity of the Lisbon venue?\u201d. Can I search the web for this?");
    expect(approvalText({ ...a, asker: " " }).lead).toBe("Someone asked:");
    expect(approvalText({ asker: null, question: "", query: "venue size" }).quote).toBe("venue size");
    expect(approvalText({ asker: "Sam", question: "", query: "" }).full).toBe("Sam asked a question. Can I search the web for this?");
  });
  it("keeps long questions short and strips quotes", () => {
    expect(shortQuestion("  \u201cHello   there\u201d ")).toBe("Hello there");
    const long = shortQuestion("x".repeat(300));
    expect(long.length).toBe(140);
    expect(long.endsWith("\u2026")).toBe(true);
  });
  it("counts down to the expiry and maps Escape to Don't", () => {
    const c = countdown({ shown_at_ms: 0, deadline_ms: 90_000 }, 45_000);
    expect(c.secondsLeft).toBe(45);
    expect(c.fraction).toBeCloseTo(0.5);
    expect(approvalKey("Escape")).toBe("deny");
    expect(approvalKey("Enter")).toBeNull();
  });
});

describe("upcoming meetings", () => {
  const now = Date.parse("2026-12-24T09:00:00Z");
  it("reads v3 events, keeps the choice, sorts and drops ended ones", () => {
    const ev = calendarEvents(
      {
        events: [
          { key: "meet:b", title: "Later", start: "2026-12-24T15:00:00Z", end: "2026-12-24T16:00:00Z", lumi: "skip", has_guests: true, attendees: ["a@x.com", 3] },
          { key: "meet:a", title: "Soon", start: "2026-12-24T10:00:00Z", end: "2026-12-24T10:30:00Z", lumi: "join" },
          { key: "meet:old", title: "Done", start: "2026-12-24T07:00:00Z", end: "2026-12-24T08:00:00Z" },
          { title: "No key", start: "2026-12-24T11:00:00Z" },
          { key: "meet:a", title: "Duplicate", start: "2026-12-24T10:00:00Z" },
          { key: "zoom:1", title: " ", start: "2026-12-24T12:00:00Z", end: "2026-12-24T13:00:00Z", lumi: "maybe" },
        ],
      },
      now,
    );
    expect(ev.map((e) => e.key)).toEqual(["meet:a", "zoom:1", "meet:b"]);
    expect(ev[0].lumi).toBe("join");
    expect(ev[1]).toMatchObject({ title: "Meeting", lumi: "auto", has_guests: false });
    expect(ev[2]).toMatchObject({ lumi: "skip", has_guests: true, attendees: ["a@x.com"] });
  });
  it("accepts an older engine's upcoming list and junk", () => {
    expect(calendarEvents({ events: 3, upcoming: [{ key: "k", title: "T", start: "2026-12-24T10:00:00Z", end: "2026-12-24T11:00:00Z" }] }, now)).toHaveLength(1);
    expect(calendarEvents(null)).toEqual([]);
    expect(calendarEvents({ events: [null, "x"] })).toEqual([]);
  });
  it("labels the choices by the joining permission", () => {
    expect(eventChoiceOptions("ask").map((o) => o.label)).toEqual(["Ask me", "Join automatically", "Skip"]);
    expect(eventChoiceOptions("quiet")[0].label).toBe("Default (Join quietly)");
    expect(isEventChoice("join")).toBe(true);
    expect(isEventChoice("always")).toBe(false);
  });
  it("encodes keys in the path", () => {
    expect(eventChoicePath("teams:19:meeting_x@thread.v2")).toBe("/api/companion/calendar/events/teams%3A19%3Ameeting_x%40thread.v2");
    expect(eventChoicePath("meet.google.com/abc")).toBe("/api/companion/calendar/events/meet.google.com%2Fabc");
  });
  it("formats the time relative to today", () => {
    const today = new Date(2026, 11, 24, 8, 0);
    expect(formatEventTime(new Date(2026, 11, 24, 10, 0).toISOString(), today)).toMatch(/^Today /);
    expect(formatEventTime(new Date(2026, 11, 25, 10, 0).toISOString(), today)).toMatch(/^Tomorrow /);
    expect(formatEventTime("nope", today)).toBe("");
  });
});

describe("meeting settings (guests, tools, answers)", () => {
  it("reads defaults from an older engine", () => {
    expect(meetingSettings({ assistant: { voice_replies: true } })).toEqual({
      guests: { mode: "notes_only", team_domains: [], team_names: [] },
      web_search: "ask",
      voice_replies: true,
    });
    expect(meetingSettings(null).voice_replies).toBe(false);
  });
  it("reads what the engine has", () => {
    const s = meetingSettings({
      guests: { mode: "stay_out", team_domains: ["acme.com", 1], team_names: ["Priya Shah"] },
      tools: { web_search: "never", approval_timeout_s: 90 },
      assistant: { voice_replies: false },
    });
    expect(s.guests).toEqual({ mode: "stay_out", team_domains: ["acme.com"], team_names: ["Priya Shah"] });
    expect(s.web_search).toBe("never");
    expect(meetingSettings({ guests: { mode: "whatever" }, tools: { web_search: "sometimes" } })).toMatchObject({ guests: { mode: "notes_only" }, web_search: "ask" });
  });
  it("parses team domains and names", () => {
    expect(parseDomains("acme.com, @Acme.co.uk\npriya@lumi.dev *.example.org acme.com")).toEqual({
      domains: ["acme.com", "acme.co.uk", "lumi.dev", "example.org"],
      errors: [],
    });
    expect(parseDomains("localhost not_a.domain").errors).toEqual(["localhost", "not_a.domain"]);
    expect(parseNames("Priya Shah\n  sam  lee , priya shah\n\nLena")).toEqual(["Priya Shah", "sam lee", "Lena"]);
  });
  it("builds partial documents for the settings API", () => {
    expect(patches.guests({ mode: "allow" })).toEqual({ guests: { mode: "allow" } });
    expect(patches.webSearch("allow")).toEqual({ tools: { web_search: "allow" } });
    expect(patches.voiceReplies(true)).toEqual({ assistant: { voice_replies: true } });
    expect(GUEST_MODES.map((g) => g.value)).toEqual(["notes_only", "stay_out", "allow"]);
  });
  it("has its own settings page", () => {
    expect(SECTIONS.map((s) => s.id)).toContain("meetings");
    expect(parseRoute("#/settings/meetings")).toEqual({ view: "settings", section: "meetings" });
  });
});

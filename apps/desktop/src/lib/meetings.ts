// Settings > Meetings: upcoming calendar meetings with a per-meeting choice, outside guests, tools and
// answers (contract v3). Pure helpers, unit-tested; main.ts renders them.
import { policyLabel } from "./policy";
import type { JoinPolicy } from "./types";

// ----------------------------------------------------------------------------- upcoming meetings

export type EventChoice = "auto" | "join" | "skip";

export interface CalendarEvent {
  key: string;
  title: string;
  start: string;
  end: string;
  url?: string | null;
  app?: string | null;
  attendees?: string[];
  has_guests?: boolean;
  lumi: EventChoice;
}

const CHOICES: EventChoice[] = ["auto", "join", "skip"];

/**
 * Events from `GET /api/companion/calendar`: the `events` list (v3), or `upcoming` from older engines.
 * Events without a key cannot carry a choice and are left out; ended ones too. Soonest first.
 */
export function calendarEvents(resp: unknown, nowMs = Date.now()): CalendarEvent[] {
  const r = (resp && typeof resp === "object" ? resp : {}) as Record<string, unknown>;
  const raw = Array.isArray(r.events) ? r.events : Array.isArray(r.upcoming) ? r.upcoming : [];
  const out: CalendarEvent[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const key = typeof e.key === "string" ? e.key : "";
    const start = typeof e.start === "string" ? e.start : "";
    const end = typeof e.end === "string" ? e.end : start;
    if (!key || !start || seen.has(key)) continue;
    const endMs = Date.parse(end);
    if (Number.isFinite(endMs) && endMs < nowMs) continue;
    seen.add(key);
    out.push({
      key,
      title: typeof e.title === "string" && e.title.trim() ? e.title.trim() : "Meeting",
      start,
      end,
      url: typeof e.url === "string" ? e.url : null,
      app: typeof e.app === "string" ? e.app : null,
      attendees: Array.isArray(e.attendees) ? e.attendees.filter((a): a is string => typeof a === "string") : [],
      has_guests: e.has_guests === true,
      lumi: CHOICES.includes(e.lumi as EventChoice) ? (e.lumi as EventChoice) : "auto",
    });
  }
  return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** The three choices of a calendar meeting. "auto" follows the joining permission. */
export function eventChoiceOptions(policy: JoinPolicy): { value: EventChoice; label: string }[] {
  return [
    { value: "auto", label: policy === "ask" ? "Ask me" : `Default (${policyLabel(policy)})` },
    { value: "join", label: "Join automatically" },
    { value: "skip", label: "Skip" },
  ];
}

export function isEventChoice(v: unknown): v is EventChoice {
  return CHOICES.includes(v as EventChoice);
}

/** API path for a meeting's choice (keys hold links and colons, so they are encoded). */
export function eventChoicePath(key: string): string {
  return `/api/companion/calendar/events/${encodeURIComponent(key)}`;
}

/** "Today 10:00", "Tomorrow 9:30 AM", "Thu 14:00" in the user's clock format. */
export function formatEventTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} ${time}`;
}

// ----------------------------------------------------------------------------- runtime settings

export type GuestMode = "notes_only" | "allow" | "stay_out";
export type WebSearch = "ask" | "allow" | "never";

export interface GuestSettings {
  mode: GuestMode;
  team_domains: string[];
  team_names: string[];
}

export interface MeetingSettings {
  guests: GuestSettings;
  web_search: WebSearch;
  voice_replies: boolean;
}

export const GUEST_MODES: { value: GuestMode; title: string; detail: string }[] = [
  {
    value: "notes_only",
    title: "Notes only",
    detail: "With outside guests I still post my notice and take notes, but I don't answer, post recaps or share docs in the call. Answers come to you.",
  },
  {
    value: "stay_out",
    title: "Stay out",
    detail: "I don't offer to join calendar meetings with outside guests, and I leave if one joins.",
  },
  { value: "allow", title: "Treat everyone the same", detail: "Outside guests change nothing." },
];

export const WEB_SEARCH_OPTIONS: { value: WebSearch; label: string; detail: string }[] = [
  { value: "ask", label: "Ask first", detail: "I ask you before I search the web for an answer." },
  { value: "allow", label: "Always", detail: "I search the web whenever an answer needs it." },
  { value: "never", label: "Never", detail: "I only answer from the meeting and what I know." },
];

/** Read the v3 sections from a `GET /api/settings` document (missing keys = contract defaults). */
export function meetingSettings(doc: unknown): MeetingSettings {
  const d = (doc && typeof doc === "object" ? doc : {}) as Record<string, Record<string, unknown> | undefined>;
  const g = d.guests ?? {};
  const t = d.tools ?? {};
  const a = d.assistant ?? {};
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    guests: {
      mode: GUEST_MODES.some((m) => m.value === g.mode) ? (g.mode as GuestMode) : "notes_only",
      team_domains: strings(g.team_domains),
      team_names: strings(g.team_names),
    },
    web_search: WEB_SEARCH_OPTIONS.some((o) => o.value === t.web_search) ? (t.web_search as WebSearch) : "ask",
    voice_replies: a.voice_replies === true,
  };
}

/** Team email domains typed by the user (commas, spaces or lines): "acme.com", "@acme.com" or a full address. */
export function parseDomains(text: string): { domains: string[]; errors: string[] } {
  const domains: string[] = [];
  const errors: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    let v = raw.trim().toLowerCase();
    if (!v) continue;
    if (v.includes("@")) v = v.slice(v.lastIndexOf("@") + 1);
    v = v.replace(/^\*\./, "").replace(/\.$/, "");
    if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(v)) {
      if (!domains.includes(v)) domains.push(v);
    } else errors.push(raw.trim());
  }
  if (domains.length > 50) errors.push("At most 50 domains");
  return { domains: domains.slice(0, 50), errors };
}

/** Team member names, one per line or separated by commas. Duplicates (any case) are dropped. */
export function parseNames(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\n,]+/)) {
    const v = raw.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out.slice(0, 200);
}

/** Partial settings documents for `PUT /api/settings` (deep merge). */
export const patches = {
  guests: (g: Partial<GuestSettings>) => ({ guests: g }),
  webSearch: (v: WebSearch) => ({ tools: { web_search: v } }),
  voiceReplies: (on: boolean) => ({ assistant: { voice_replies: on } }),
};

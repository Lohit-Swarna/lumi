import type { MeetingStatus } from "./types";

export const ACTIVE: MeetingStatus[] = ["pending", "launching", "joining", "waiting_admission", "in_meeting", "ending"];
export const isActive = (s: MeetingStatus) => ACTIVE.includes(s);

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(r).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Parse "mm:ss", "h:mm:ss" or plain seconds. Returns null when not a time. */
export function parseClock(v: string): number | null {
  const t = v.trim();
  if (!t) return null;
  if (!/^\d+(:\d{1,2}){0,2}$/.test(t)) return null;
  return t.split(":").reduce((acc, p) => acc * 60 + Number(p), 0);
}

export function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function timeOfDay(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function relative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const diff = Math.round((now - new Date(iso).getTime()) / 1000);
  if (diff < 10) return "just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function duration(a: string | null, b: string | null, now = Date.now()): string {
  if (!a) return "";
  const ms = (b ? new Date(b).getTime() : now) - new Date(a).getTime();
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return "<1 min";
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

export function ms(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (v < 1000) return `${Math.round(v)} ms`;
  return `${(v / 1000).toFixed(v < 10000 ? 1 : 0)} s`;
}

export function num(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(v);
}

export function bytes(v: number): string {
  if (!v) return "";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let n = v;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

export const PLATFORM_LABEL: Record<string, string> = {
  google_meet: "Google Meet",
  teams: "Microsoft Teams",
  mock_meet: "Test room (Meet)",
  mock_teams: "Test room (Teams)",
  unknown: "Other",
};
export const platformLabel = (p: string) => PLATFORM_LABEL[p] ?? p;

export const LANGUAGES: [string, string][] = [
  ["", "Auto-detect"], ["en", "English"], ["hi", "Hindi"], ["ta", "Tamil"], ["te", "Telugu"], ["kn", "Kannada"],
  ["ml", "Malayalam"], ["bn", "Bengali"], ["mr", "Marathi"], ["es", "Spanish"], ["fr", "French"], ["de", "German"],
  ["it", "Italian"], ["pt", "Portuguese"], ["nl", "Dutch"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"],
  ["ar", "Arabic"], ["ru", "Russian"], ["tr", "Turkish"], ["id", "Indonesian"], ["vi", "Vietnamese"],
];
// what people speak: also the mixed settings for Indian meetings (the engine picks between the two per sentence)
export const SPOKEN_LANGUAGES: [string, string][] = [
  LANGUAGES[0], LANGUAGES[1], ["en-in", "English (India)"], ["hi-en", "Hindi + English (Hinglish)"], ...LANGUAGES.slice(2),
];
export const languageName = (code: string) =>
  [...LANGUAGES, ...SPOKEN_LANGUAGES].find(([c]) => c === code)?.[1] ?? code;

export function initials(name: string): string {
  const clean = name.replace(/\(.*?\)/g, "").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Deterministic hue for a speaker name, so each person keeps a colour across views. */
export function speakerHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = [262, 220, 190, 150, 32, 340, 280, 200];
  return hues[h % hues.length];
}

export function meetingTitle(m: { title: string; status: string; summary: { title: string } | null }): string {
  return m.summary?.title && m.status === "ended" ? m.summary.title : m.title || "Untitled meeting";
}

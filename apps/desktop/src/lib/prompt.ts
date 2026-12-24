// "Hey, can I join in?" prompt: countdown and actions (pure, unit-tested).
import type { Prompt } from "./types";

export interface Countdown {
  /** whole seconds left (never negative) */
  secondsLeft: number;
  /** 1 -> 0, for the shrinking bar */
  fraction: number;
  expired: boolean;
}

/**
 * Countdown of a prompt. `skewMs` = (Rust clock - browser clock), measured when the snapshot
 * arrived, so the bar matches the moment the app will quietly answer "Not now".
 */
export function countdown(p: Pick<Prompt, "deadline_ms" | "shown_at_ms">, browserNowMs: number, skewMs = 0): Countdown {
  const now = browserNowMs + skewMs;
  const total = Math.max(1, p.deadline_ms - p.shown_at_ms);
  const left = Math.max(0, p.deadline_ms - now);
  return {
    secondsLeft: Math.ceil(left / 1000),
    fraction: Math.max(0, Math.min(1, left / total)),
    expired: left <= 0,
  };
}

export type PromptAction =
  | { kind: "respond"; action: "join" | "decline" | "always_app" | "never_app" }
  | { kind: "respond"; action: "snooze"; snooze_minutes: number };

export interface MenuItem {
  id: string;
  label: string;
  action: PromptAction;
}

/** The small dropdown next to Join / Not now. */
export function promptMenu(appLabel: string): MenuItem[] {
  const app = appLabel === "a call" ? "these" : appLabel;
  return [
    { id: "always", label: `Always join ${app} calls`, action: { kind: "respond", action: "always_app" } },
    { id: "never", label: `Never join ${app} calls`, action: { kind: "respond", action: "never_app" } },
    { id: "snooze", label: "Pause for 1 hour", action: { kind: "respond", action: "snooze", snooze_minutes: 60 } },
  ];
}

/** Keyboard shortcuts on the bubble: Enter joins, Escape is "Not now". */
export function keyAction(key: string): PromptAction | null {
  if (key === "Enter") return { kind: "respond", action: "join" };
  if (key === "Escape") return { kind: "respond", action: "decline" };
  return null;
}

/** What to call the meeting: its title, else its link without the scheme. */
export function meetingName(title: string | null | undefined, url: string | null | undefined): string {
  const t = (title ?? "").trim();
  const code = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(t);
  if (t && !code) return t;
  if (url) return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return t;
}

/** Second line of the bubble: "Google Meet · Weekly sync". */
export function promptSubtitle(p: Prompt): string {
  const t = meetingName(p.detection.title, p.detection.url);
  return t ? `${p.app_label} \u00b7 ${t}` : p.app_label;
}

/** Short lines under "Hey, can I join in?": the consent reminder and outside guests on the invite. */
export function promptNotes(p: Prompt, remindConsent: boolean): string[] {
  const notes: string[] = [];
  if (p.detection.has_guests) notes.push("Outside guests are on the invite");
  if (remindConsent) notes.push("Make sure everyone's OK with being transcribed.");
  return notes;
}

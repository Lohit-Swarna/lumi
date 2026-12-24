// Joining permission levels: what the settings UI shows and how it maps to settings.companion
// (pure, unit-tested).
import type { AppKey, AppPolicy, CompanionSettings, JoinMode, JoinPolicy } from "./types";

export interface PolicyCard {
  value: JoinPolicy;
  title: string;
  detail: string;
}

export const POLICY_CARDS: PolicyCard[] = [
  { value: "ask", title: "Always ask", detail: "I ask \u201cHey, can I join in?\u201d every time a meeting starts." },
  { value: "auto", title: "Join without asking", detail: "I join right away and show a notice with a one-click Leave." },
  {
    value: "calendar",
    title: "Join meetings on my calendar, ask for the rest",
    detail: "Meetings from your calendar links are joined automatically; for anything else I ask.",
  },
  { value: "quiet", title: "Join quietly", detail: "I join without asking, only listen and take notes. I never speak or post." },
  { value: "never", title: "Never join", detail: "I stay paused until you change this." },
];

export const APP_ROWS: { key: AppKey; label: string }[] = [
  { key: "google_meet", label: "Google Meet" },
  { key: "teams", label: "Microsoft Teams" },
  { key: "zoom", label: "Zoom" },
  { key: "webex", label: "Webex" },
  { key: "slack", label: "Slack huddles" },
  { key: "other", label: "Other calls" },
];

export const APP_POLICY_OPTIONS: { value: AppPolicy; label: string }[] = [
  { value: "inherit", label: "Use the default" },
  { value: "ask", label: "Always ask" },
  { value: "auto", label: "Join without asking" },
  { value: "quiet", label: "Join quietly" },
  { value: "never", label: "Never join" },
];

export const DEFAULT_JOIN_MODE: JoinMode = "auto";

export const JOIN_MODES: { value: JoinMode; title: string; detail: string; note: string }[] = [
  {
    value: "auto",
    title: "Automatic",
    detail: "Join as a participant when it can, otherwise listen on this computer.",
    note: "On Google Meet and Microsoft Teams I join as a visible participant and say hello in the chat. For other apps I listen right here.",
  },
  {
    value: "participant_bot",
    title: "Join as a participant",
    detail: "I join Google Meet or Microsoft Teams as a visible AI participant and answer in the chat.",
    note: "Needs the meeting link, the host may have to let me in, and it does not work for Zoom, Webex or Slack.",
  },
  {
    value: "listen_local",
    title: "Listen on this computer",
    detail: "I listen to what you hear and to your microphone, right here. Nobody else sees me in the call.",
    note: "Works with every meeting app. Remember to tell the others that notes are being taken.",
  },
];

export function joinModeLabel(mode: JoinMode | string | null | undefined): string {
  return JOIN_MODES.find((m) => m.value === mode)?.title ?? JOIN_MODES[0].title;
}

/** What a per-app choice resolves to, given the default policy. */
export function effectivePolicy(s: Pick<CompanionSettings, "join_policy" | "apps">, app: AppKey): JoinPolicy {
  const own = s.apps?.[app] ?? "inherit";
  return own === "inherit" ? s.join_policy : own;
}

export function policyLabel(p: JoinPolicy): string {
  return POLICY_CARDS.find((c) => c.value === p)?.title ?? p;
}

/** The partial settings to PUT when a radio card is picked. */
export function policyPatch(value: JoinPolicy): Partial<CompanionSettings> {
  return { join_policy: value };
}

export function appPatch(app: AppKey, value: AppPolicy): { apps: Partial<Record<AppKey, AppPolicy>> } {
  return { apps: { [app]: value } };
}

/** Normalise the calendar links typed by the user (one per line). Returns links and errors. */
export function parseIcsUrls(text: string): { urls: string[]; errors: string[] } {
  const urls: string[] = [];
  const errors: string[] = [];
  for (const raw of text.split(/\s+/)) {
    const line = raw.trim();
    if (!line) continue;
    const fixed = line.startsWith("webcal://") ? `https://${line.slice("webcal://".length)}` : line;
    try {
      const u = new URL(fixed);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
      if (!urls.includes(u.toString())) urls.push(u.toString());
    } catch {
      errors.push(line.length > 48 ? `${line.slice(0, 45)}...` : line);
    }
  }
  if (urls.length > 10) errors.push("At most 10 calendars");
  return { urls: urls.slice(0, 10), errors };
}

/** Short summary for the panel / tray: "Asks before joining" etc. */
export function policySummary(s: CompanionSettings): string {
  switch (s.join_policy) {
    case "ask":
      return "I ask before I join a meeting.";
    case "auto":
      return "I join meetings without asking.";
    case "calendar":
      return "I join calendar meetings and ask for the rest.";
    case "quiet":
      return "I join quietly and only take notes.";
    case "never":
      return "I don't join meetings.";
  }
}

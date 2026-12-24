/**
 * Pure logic for Lumi's join permissions, meeting detections and first-run setup.
 * The backend is the source of truth for decisions; `decide()` mirrors the documented rules so the demo
 * server can answer and the settings page can preview what each app will do.
 */
import type {
  AppPolicy,
  CompanionApp,
  CompanionSettings,
  Detection,
  DetectionDecision,
  JoinPolicy,
  LiveEvent,
  SetupComponent,
  SetupStatus,
} from "./types";

export const COMPANION_APPS: { id: CompanionApp; label: string }[] = [
  { id: "google_meet", label: "Google Meet" },
  { id: "teams", label: "Microsoft Teams" },
  { id: "zoom", label: "Zoom" },
  { id: "webex", label: "Webex" },
  { id: "slack", label: "Slack huddles" },
  { id: "other", label: "Other apps" },
];

export function appLabel(app: string): string {
  return COMPANION_APPS.find((a) => a.id === app)?.label ?? (app ? app.replace(/_/g, " ") : "Meeting");
}

export const JOIN_POLICIES: { value: JoinPolicy; title: string; body: string }[] = [
  { value: "ask", title: "Always ask", body: "When a call starts, Lumi pops up and asks “Hey, can I join in?” Nothing happens until you answer." },
  { value: "auto", title: "Join without asking", body: "Lumi joins right away and shows a small notice with a one-click Leave." },
  { value: "calendar", title: "Join meetings on my calendar, ask for the rest", body: "Meetings that match an event on your calendar are joined automatically. Anything else gets a question first." },
  { value: "quiet", title: "Join quietly", body: "Joins without asking, but only listens and takes notes. It never speaks or posts in the chat." },
  { value: "never", title: "Never join", body: "Lumi stays out of your calls until you change this. You can still start it by hand." },
];

export const APP_POLICY_LABELS: Record<AppPolicy, string> = {
  inherit: "Use my default",
  ask: "Always ask",
  auto: "Join without asking",
  quiet: "Join quietly",
  never: "Never join",
};

export const DECISION_LABELS: Record<DetectionDecision, string> = {
  ask: "Asked you",
  join: "Joined",
  quiet: "Joined quietly",
  ignore: "Stayed out",
  never: "Stayed out",
};

export function policyTitle(p: JoinPolicy): string {
  return JOIN_POLICIES.find((x) => x.value === p)?.title ?? p;
}

// ------------------------------------------------------------------ pausing

export function isSnoozed(c: Pick<CompanionSettings, "snooze_until">, now = Date.now()): boolean {
  if (!c.snooze_until) return false;
  const t = Date.parse(c.snooze_until);
  return Number.isFinite(t) && t > now;
}

/** ISO time for the pause presets: one hour from now, or tomorrow at 08:00 local time. */
export function snoozeUntil(preset: "1h" | "tomorrow", now = Date.now()): string {
  if (preset === "1h") return new Date(now + 3600_000).toISOString();
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

// ------------------------------------------------------------------ policy

/** The policy that applies to one app: its override, or the global policy. Pausing wins over everything. */
export function effectivePolicy(c: CompanionSettings, app: string, now = Date.now()): JoinPolicy {
  if (isSnoozed(c, now)) return "never";
  const override = (c.apps as Record<string, AppPolicy | undefined>)[app] ?? c.apps.other ?? "inherit";
  return override === "inherit" ? c.join_policy : override;
}

/**
 * What Lumi does when it notices a meeting in `app` (mirrors the backend rules).
 * `onCalendar` says whether the meeting matched an event from `calendar_ics_urls`.
 */
export function decide(c: CompanionSettings, app: string, opts: { onCalendar?: boolean; now?: number } = {}): { decision: DetectionDecision; reason: string } {
  const now = opts.now ?? Date.now();
  if (isSnoozed(c, now)) return { decision: "ignore", reason: "Paused" };
  const override = (c.apps as Record<string, AppPolicy | undefined>)[app] ?? "inherit";
  const policy = effectivePolicy(c, app, now);
  const why = override !== "inherit" ? `Your setting for ${appLabel(app)}` : "Your default";
  switch (policy) {
    case "never":
      return { decision: "ignore", reason: `${why}: never join` };
    case "auto":
      return { decision: "join", reason: `${why}: join without asking` };
    case "quiet":
      return { decision: "quiet", reason: `${why}: join quietly` };
    case "calendar":
      return opts.onCalendar ? { decision: "join", reason: "On your calendar" } : { decision: "ask", reason: "Not on your calendar" };
    default:
      return { decision: "ask", reason: `${why}: always ask` };
  }
}

// ------------------------------------------------------------------ calendar links

/**
 * Validate a calendar subscription link. Only https is accepted (webcal:// is the same feed over https, so it
 * is rewritten). Returns the normalised URL or an error message.
 */
export function validateIcsUrl(input: string, existing: string[] = []): { url: string } | { error: string } {
  let raw = input.trim();
  if (!raw) return { error: "Paste a calendar link first." };
  if (/^webcals?:\/\//i.test(raw)) raw = raw.replace(/^webcals?:\/\//i, "https://");
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { error: "That doesn't look like a link." };
  }
  if (u.protocol !== "https:") return { error: "Use an https:// link so your calendar is fetched securely." };
  if (!u.hostname.includes(".") && u.hostname !== "localhost") return { error: "That link has no valid host." };
  if (u.username || u.password) return { error: "Links with a user name or password in them are not supported." };
  const url = u.toString();
  if (existing.includes(url)) return { error: "This calendar is already added." };
  return { url };
}

/** Show a calendar link without its secret path: host and an ellipsis. */
export function maskIcsUrl(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).at(-1) ?? "";
    return `${u.host}/…${last.length > 14 ? last.slice(-14) : last ? `/${last}` : ""}`;
  } catch {
    return url;
  }
}

// ------------------------------------------------------------------ detections

/** A detection that is still waiting for an answer (decision "ask", not answered, not expired). */
export function isPending(d: Detection, now = Date.now()): boolean {
  if (d.decision !== "ask") return false;
  if (d.status && d.status !== "pending") return false;
  const exp = Date.parse(d.expires_at);
  return !Number.isFinite(exp) || exp > now;
}

/** One line for a detection's outcome. */
export function detectionOutcome(d: Detection, now = Date.now()): { label: string; tone: "violet" | "green" | "blue" | "neutral" | "amber" } {
  if (d.decision === "ignore" || d.decision === "never") return { label: "Stayed out", tone: "neutral" };
  if (d.status === "joined") return { label: d.decision === "quiet" ? "Joined quietly" : "Joined", tone: "green" };
  if (d.status === "declined") return { label: "Not now", tone: "neutral" };
  if (d.status === "snoozed") return { label: "Paused", tone: "neutral" };
  if (d.decision === "ask") return isPending(d, now) ? { label: "Waiting for you", tone: "violet" } : { label: "No answer", tone: "amber" };
  if (d.decision === "join") return { label: "Joined", tone: "green" };
  if (d.decision === "quiet") return { label: "Joined quietly", tone: "blue" };
  return { label: "Stayed out", tone: "neutral" };
}

const detectionTime = (d: Detection) => d.created_at ?? d.started_at ?? "";

/** Apply a `meeting_detected` / `detection_updated` event to a newest-first list (upsert by id, capped). */
export function applyDetectionEvent(list: Detection[], e: LiveEvent, max = 20): Detection[] {
  if (e.type !== "meeting_detected" && e.type !== "detection_updated") return list;
  const d = e.data;
  if (!d || !d.id) return list;
  const i = list.findIndex((x) => x.id === d.id);
  let next: Detection[];
  if (i >= 0) {
    next = list.slice();
    next[i] = { ...list[i], ...d };
  } else {
    if (e.type === "detection_updated") return list; // an update for something we never saw: ignore
    next = [d, ...list];
  }
  return sortDetections(next).slice(0, max);
}

export function sortDetections(list: Detection[]): Detection[] {
  return [...list].sort((a, b) => detectionTime(b).localeCompare(detectionTime(a)));
}

// ------------------------------------------------------------------ setup

/** Apply a `setup_progress` / `setup_done` event to the setup status. */
export function applySetupEvent(s: SetupStatus | undefined, e: LiveEvent): SetupStatus | undefined {
  if (!s) return s;
  if (e.type === "setup_progress") {
    const c = e.data;
    const has = s.components.some((x) => x.id === c.id);
    const components = has ? s.components.map((x) => (x.id === c.id ? { ...x, ...c } : x)) : [...s.components, c];
    return { ...s, components, ready: components.every((x) => x.status === "ready") ? s.ready : false };
  }
  if (e.type === "setup_done") {
    return { ...s, ready: !!e.data?.ready, components: e.data?.ready ? s.components.map((x) => ({ ...x, status: "ready", downloaded_bytes: x.size_bytes })) : s.components };
  }
  return s;
}

export interface SetupProgress {
  total: number;
  done: number;
  pct: number;
  /** Components still to download (missing or errored). */
  remaining: SetupComponent[];
  active: boolean;
  failed: SetupComponent[];
}

export function setupProgress(s: SetupStatus): SetupProgress {
  const total = s.components.reduce((a, c) => a + (c.size_bytes || 0), 0);
  const done = s.components.reduce((a, c) => a + (c.status === "ready" ? c.size_bytes : Math.min(c.downloaded_bytes || 0, c.size_bytes || 0)), 0);
  return {
    total,
    done,
    pct: total ? Math.min(100, Math.round((done / total) * 100)) : s.ready ? 100 : 0,
    remaining: s.components.filter((c) => c.status === "missing" || c.status === "error"),
    active: s.components.some((c) => c.status === "queued" || c.status === "downloading" || c.status === "verifying"),
    failed: s.components.filter((c) => c.status === "error"),
  };
}

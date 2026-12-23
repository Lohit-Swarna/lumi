// Lumi's "Can I join in?" flow in the extension (contract: "v2: Lumi desktop companion").
//
// When a Meet call starts in a tab, the service worker reports it to the backend
// (POST /api/companion/detections, source "extension"). The backend decides (ask / join / quiet / ignore)
// and the desktop app, if it runs, shows the prompt. If nobody has answered after a short grace period
// (no desktop app), the extension asks itself: the toolbar badge shows "?" and the popup / side panel show
// the prompt. Pure helpers here, so they can be unit tested.

import type { Detection, DetectionDecision } from "./types";

export const PROMPTS_KEY = "joinPrompts";
export const REPORTED_KEY = "reportedMeetings";

/** How long the desktop app gets to handle a detection before the extension shows its own prompt. */
export const ASK_GRACE_MS = 4000;
/** Prompt lifetime when the backend sends no expires_at. */
export const DEFAULT_PROMPT_MS = 45_000;

export interface JoinPrompt {
  tabId: number;
  detectionId: string;
  decision: DetectionDecision;
  meetingCode: string;
  title: string;
  reason: string;
  createdAt: number;
  expiresAt: number;
  /** Shown under the question, e.g. why an automatic join needs a click. */
  note?: string;
}

/** What the extension does with a detection once the grace period is over. */
export type DetectionPlan = "prompt" | "autostart" | "none";

/**
 * - `ask`: prompt the user.
 * - `join` / `quiet`: start capture right away only if the user already confirmed consent for this meeting in
 *   this browser session (and a capture can start); otherwise prompt, so consent is always explicit.
 * - `ignore`: nothing.
 * Nothing happens when someone already answered (desktop app or dashboard) or the detection expired.
 */
export function planFor(d: Pick<Detection, "decision" | "status" | "meeting_id" | "expires_at">, opts: { consented: boolean; now?: number }): DetectionPlan {
  const now = opts.now ?? Date.now();
  if (d.decision === "ignore") return "none";
  if (answered(d)) return "none";
  if (d.decision === "ask") return expiresAt(d, now) > now ? "prompt" : "none";
  return opts.consented ? "autostart" : "prompt";
}

/** Someone (desktop app, dashboard, another tab) already acted on this detection. */
export function answered(d: Pick<Detection, "status" | "meeting_id">): boolean {
  return (!!d.status && d.status !== "pending") || !!d.meeting_id;
}

export function expiresAt(d: Pick<Detection, "expires_at">, now = Date.now()): number {
  const t = d.expires_at ? Date.parse(d.expires_at) : NaN;
  return Number.isFinite(t) ? t : now + DEFAULT_PROMPT_MS;
}

export function makePrompt(tabId: number, meetingCode: string, title: string, d: Detection, now = Date.now(), note?: string): JoinPrompt {
  return {
    tabId,
    detectionId: d.id,
    decision: d.decision,
    meetingCode,
    title: d.title || title,
    reason: d.reason ?? "",
    createdAt: now,
    // join/quiet prompts (consent missing) have no backend timeout of their own: keep them up a while
    expiresAt: d.decision === "ask" ? expiresAt(d, now) : Math.max(expiresAt(d, now), now + 5 * 60_000),
    ...(note ? { note } : {}),
  };
}

export function isPromptLive(p: JoinPrompt | undefined, now = Date.now()): p is JoinPrompt {
  return !!p && p.expiresAt > now;
}

/** A still-pending detection from a list (GET /api/companion/detections). */
export function stillPending(list: Detection[], id: string, now = Date.now()): boolean {
  const d = list.find((x) => x.id === id);
  return !!d && !answered(d) && expiresAt(d, now) > now;
}

export interface Badge {
  text: string;
  color: string;
}
export const BADGE_COLORS = { rec: "#dc2626", ask: "#8b5cf6", meet: "#6d43ec" } as const;

/** Toolbar badge for a tab: REC while recording it, "?" while Lumi asks to join, MEET while in a call. */
export function badgeFor(s: { recording: boolean; prompt: boolean; inCall: boolean }): Badge {
  if (s.recording) return { text: "REC", color: BADGE_COLORS.rec };
  if (s.prompt) return { text: "?", color: BADGE_COLORS.ask };
  return { text: s.inCall ? "MEET" : "", color: BADGE_COLORS.meet };
}

/** Prompt headline and button wording per decision. */
export function promptCopy(p: Pick<JoinPrompt, "decision">): { title: string; body: string; join: string } {
  if (p.decision === "quiet")
    return { title: "Hey, can I join in?", body: "Your settings say to join quietly: I'll only listen and take notes.", join: "Join quietly" };
  if (p.decision === "join") return { title: "Hey, can I join in?", body: "Your settings say to join this call.", join: "Join" };
  return { title: "Hey, can I join in?", body: "I can take notes, answer questions and translate.", join: "Join" };
}

/** Plain one-line notices for the v4 call events. Pure, unit tested. */
import type { LiveEvent } from "./types";

export type NoticeKind = "stopped_listening" | "fallback_local" | "platform_changed" | "muted_by_host" | "rejoining";

export interface MeetingNotice {
  kind: NoticeKind;
  text: string;
  tone: "info" | "warn";
  at: number;
}

const APP: Record<string, string> = { google_meet: "Google Meet", teams: "Microsoft Teams", zoom: "Zoom" };

export function noticeFor(e: LiveEvent, botName = "Lumi", now = Date.now()): MeetingNotice | null {
  const name = botName || "Lumi";
  switch (e.type) {
    case "stopped_listening": {
      const by = (e.data?.by ?? "").trim();
      return { kind: e.type, tone: "info", at: now, text: by && by.toLowerCase() !== "you" ? `${by} asked ${name} to stop listening, so it stopped and left.` : `${name} stopped listening.` };
    }
    case "fallback_local":
      return { kind: e.type, tone: "info", at: now, text: `${name} couldn't join the call itself, so it's listening on your computer instead.` };
    case "platform_changed":
      return { kind: e.type, tone: "warn", at: now, text: `${APP[e.data?.platform ?? ""] ?? "The meeting app"} changed how it looks. Some of ${name}'s features may not work until ${name} updates.` };
    case "muted_by_host":
      return { kind: e.type, tone: "info", at: now, text: `The host muted ${name}. It answers in the chat instead.` };
    case "rejoining":
      return { kind: e.type, tone: "warn", at: now, text: `${name} lost the call and is joining again${e.data?.attempt && e.data.attempt > 1 ? ` (try ${e.data.attempt})` : ""}.` };
    default:
      return null;
  }
}

export function addNotice(list: MeetingNotice[], n: MeetingNotice | null): MeetingNotice[] {
  if (!n) return list;
  return [...list.filter((x) => !(x.kind === n.kind && x.text === n.text)), n].slice(-5);
}

/** What each kind of approval is about. */
export const APPROVAL_TOOLS: Record<string, { title: string; ask: string; allowed: string; denied: string }> = {
  web_search: { title: "wants to search the web", ask: "Search the web for this?", allowed: "Web search allowed", denied: "No web search" },
  create_doc: { title: "wants to start a doc", ask: "Start a doc for this?", allowed: "Doc allowed", denied: "No doc" },
  create_board: { title: "wants to start a whiteboard", ask: "Start a whiteboard for this?", allowed: "Whiteboard allowed", denied: "No whiteboard" },
  share_recap: { title: "wants to share a recap in the call", ask: "Share a recap in the call?", allowed: "Recap allowed", denied: "No recap" },
};

export function approvalTool(tool: string | undefined) {
  return APPROVAL_TOOLS[tool || "web_search"] ?? { title: "needs your OK", ask: "Is this OK?", allowed: "Allowed", denied: "Not allowed" };
}

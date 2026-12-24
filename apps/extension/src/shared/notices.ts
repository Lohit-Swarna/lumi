// Plain one-line notices for the v4 call events (contract v4, "New WebSocket events"). Pure, unit tested.

import type { ServerEvent } from "./protocol";

export type NoticeKind = "stopped_listening" | "fallback_local" | "platform_changed" | "muted_by_host" | "rejoining";

export interface Notice {
  kind: NoticeKind;
  text: string;
  tone: "info" | "warn";
  at: number;
}

const PLATFORM_NAMES: Record<string, string> = {
  google_meet: "Google Meet",
  meet: "Google Meet",
  teams: "Microsoft Teams",
  zoom: "Zoom",
};

export function noticeFor(ev: ServerEvent, botName = "Lumi", now = Date.now()): Notice | null {
  const name = botName || "Lumi";
  switch (ev.type) {
    case "stopped_listening": {
      const by = (ev.data.by ?? "").trim();
      const who = by && by.toLowerCase() !== "you" ? by : "";
      return {
        kind: ev.type,
        tone: "info",
        at: now,
        text: who ? `${who} asked ${name} to stop listening. ${name} stopped.` : `${name} stopped listening.`,
      };
    }
    case "fallback_local":
      return { kind: ev.type, tone: "info", at: now, text: `${name} couldn't join the call itself, so it's listening on this computer instead.` };
    case "platform_changed": {
      const app = PLATFORM_NAMES[ev.data.platform ?? ""] ?? "The meeting app";
      return { kind: ev.type, tone: "warn", at: now, text: `${app} changed how it looks. Some of ${name}'s features may not work until ${name} updates.` };
    }
    case "muted_by_host":
      return { kind: ev.type, tone: "info", at: now, text: `The host muted ${name}. It will answer in the chat instead.` };
    case "rejoining":
      return { kind: ev.type, tone: "warn", at: now, text: `The call dropped for ${name}. It's joining again\u2026` };
    default:
      return null;
  }
}

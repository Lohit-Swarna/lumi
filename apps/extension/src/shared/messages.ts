// Typed chrome.runtime messages between the content script, the service worker (relay and state owner),
// the offscreen document (WebSocket + audio owner) and the extension pages (popup, side panel, options).
// Every message names its target so the many listeners can ignore what is not for them.

import type { ClientMessage, ServerEvent } from "./protocol";
import type { ApprovalDecision } from "./types";
import type { MeetState } from "./state";
import type { ConnState, FatalKind, StateInfo, StreamStats } from "./streamClient";

// ------------------------------------------------------------------ to the service worker

export type ToWorker =
  // from the content script
  | { target: "sw"; kind: "meet/state"; state: Omit<MeetState, "tabId" | "updatedAt"> }
  | { target: "sw"; kind: "meet/chat"; sender: string; text: string }
  | { target: "sw"; kind: "meet/participants"; names: string[] }
  | { target: "sw"; kind: "meet/chatSent"; text: string; ok: boolean; error?: string }
  | { target: "sw"; kind: "pill/stop" }
  // from extension pages
  | { target: "sw"; kind: "session/start"; tabId: number; consent: boolean }
  | { target: "sw"; kind: "session/stop" }
  | { target: "sw"; kind: "session/ask"; question: string }
  | { target: "sw"; kind: "session/approve"; interactionId: number; chat: boolean; voice: boolean }
  | { target: "sw"; kind: "session/dismiss"; interactionId: number }
  | { target: "sw"; kind: "session/toolApproval"; approvalId: string; decision: ApprovalDecision }
  | { target: "sw"; kind: "session/reset" }
  // Lumi's "Can I join in?" prompt (shown in the popup / side panel when the desktop app did not answer)
  | { target: "sw"; kind: "prompt/answer"; tabId: number; action: "join" | "decline"; consent: boolean }
  | { target: "sw"; kind: "prompt/refresh"; tabId: number }
  | { target: "sw"; kind: "settings/changed" }
  // v4: pairing with the Lumi app on this computer, and describing the shared screen
  | { target: "sw"; kind: "pair/refresh"; force?: boolean }
  | { target: "sw"; kind: "session/screen" }
  // from the offscreen document
  | { target: "sw"; kind: "offscreen/event"; event: ServerEvent }
  | { target: "sw"; kind: "offscreen/conn"; state: ConnState; info: StateInfo; stats: StreamStats; level: number }
  | { target: "sw"; kind: "offscreen/fatal"; fatal: FatalKind; message: string }
  | { target: "sw"; kind: "offscreen/audioError"; message: string; mic?: boolean }
  | { target: "sw"; kind: "offscreen/closed" };

// ------------------------------------------------------------------ to the offscreen document

export interface OffscreenStartConfig {
  meetingId: string;
  wsUrl: string;
  backendUrl: string;
  apiToken: string;
  /** chrome.tabCapture stream id, or "synthetic" in test builds (a generated tone). */
  streamId: string;
  includeMic: boolean;
}

export type ToOffscreen =
  | { target: "offscreen"; kind: "offscreen/start"; config: OffscreenStartConfig }
  | { target: "offscreen"; kind: "offscreen/send"; msg: ClientMessage }
  | { target: "offscreen"; kind: "offscreen/stop" }
  | { target: "offscreen"; kind: "offscreen/close" }
  | { target: "offscreen"; kind: "offscreen/status" }
  | { target: "offscreen"; kind: "offscreen/play"; wavB64: string };

export interface OffscreenStatus {
  running: boolean;
  meetingId: string | null;
  conn: ConnState | "idle";
}

// ------------------------------------------------------------------ to the content script

export type ToContent =
  | { target: "content"; kind: "content/session"; active: boolean; botName: string }
  | { target: "content"; kind: "content/sendChat"; text: string; interactionId?: number }
  | { target: "content"; kind: "content/speak"; wavB64: string }
  | { target: "content"; kind: "content/getState" };

export type Message = ToWorker | ToOffscreen | ToContent;

export interface Reply {
  ok: boolean;
  error?: string;
  errorKind?: string;
  [k: string]: unknown;
}

export function sendToWorker(msg: ToWorker): Promise<Reply> {
  return chrome.runtime.sendMessage(msg) as Promise<Reply>;
}

export function isFor<T extends Message["target"]>(msg: unknown, target: T): msg is Extract<Message, { target: T }> {
  return typeof msg === "object" && msg !== null && (msg as { target?: unknown }).target === target;
}

// ------------------------------------------------------------------ page <-> MAIN world bridge

/** window.postMessage channel between the isolated content script and the MAIN-world mic hook. */
export const PAGE_CHANNEL = "meetmind-ai/v1";

export type PageBridgeMessage =
  | { channel: typeof PAGE_CHANNEL; from: "isolated"; kind: "speak"; wavB64: string }
  | { channel: typeof PAGE_CHANNEL; from: "isolated"; kind: "hello" }
  | { channel: typeof PAGE_CHANNEL; from: "main"; kind: "hook"; active: boolean; wrapped: number };

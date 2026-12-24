// Extension stream protocol: WS /api/extension/sessions/{id}/stream?token=
// Builders for client -> server text frames and a defensive parser for server -> client messages.

import type { Activity, ApprovalDecision, Interaction, Meeting, Segment, Summary, ToolApproval } from "./types";

// ---------------------------------------------------------------- client -> server

export type ClientMessage =
  | { type: "chat"; sender: string; text: string }
  | { type: "participants"; names: string[] }
  | { type: "ask"; question: string }
  | { type: "chat_sent"; text: string }
  | { type: "approve"; interaction_id: number; chat: boolean; voice: boolean }
  | { type: "dismiss"; interaction_id: number }
  | { type: "stop" }
  | { type: "ping" };

const MAX_TEXT = 4000;

function clean(text: string, max = MAX_TEXT): string {
  return text.replace(/\u0000/g, "").trim().slice(0, max);
}

export const build = {
  chat: (sender: string, text: string): ClientMessage => ({
    type: "chat",
    sender: clean(sender, 200) || "Participant",
    text: clean(text),
  }),
  participants: (names: string[]): ClientMessage => ({
    type: "participants",
    names: [...new Set(names.map((n) => clean(n, 200)).filter(Boolean))],
  }),
  ask: (question: string): ClientMessage => ({ type: "ask", question: clean(question) }),
  chatSent: (text: string): ClientMessage => ({ type: "chat_sent", text: clean(text) }),
  approve: (interactionId: number, opts: { chat: boolean; voice: boolean }): ClientMessage => ({
    type: "approve",
    interaction_id: interactionId,
    chat: opts.chat,
    voice: opts.voice,
  }),
  dismiss: (interactionId: number): ClientMessage => ({ type: "dismiss", interaction_id: interactionId }),
  stop: (): ClientMessage => ({ type: "stop" }),
  ping: (): ClientMessage => ({ type: "ping" }),
};

export function encodeClientMessage(msg: ClientMessage): string {
  return JSON.stringify(msg);
}

// ---------------------------------------------------------------- server -> client

export type ServerEvent =
  | { type: "status"; meeting_id: string; data: Meeting }
  | { type: "segment" | "segment_update"; meeting_id: string; data: Segment }
  | { type: "thinking"; meeting_id: string; data: { question: string; asker?: string; channel?: string } }
  | { type: "progress"; meeting_id: string; data: { question: string; stage: string } }
  | { type: "interaction" | "suggestion"; meeting_id: string; data: Interaction }
  | { type: "notes"; meeting_id: string; data: { notes: string } }
  | { type: "summary"; meeting_id: string; data: Summary }
  | { type: "activity"; meeting_id: string; data: Activity }
  | { type: "speaking"; meeting_id: string; data: { text: string; duration_s?: number } }
  | { type: "error"; meeting_id: string; data: { message: string } }
  | { type: "tool_approval"; meeting_id: string; data: ToolApproval }
  | { type: "tool_approval_resolved"; meeting_id: string; data: { id: string; decision?: ApprovalDecision | string } }
  | { type: "ping"; meeting_id: string; data: unknown }
  | { type: "send_chat"; meeting_id: string; data: { text: string; interaction_id?: number } }
  | { type: "speak"; meeting_id: string; data: { wav_b64: string; text?: string; interaction_id?: number } };

export type ServerEventType = ServerEvent["type"];

const KNOWN: ReadonlySet<string> = new Set<ServerEventType>([
  "status", "segment", "segment_update", "thinking", "progress", "interaction", "suggestion",
  "notes", "summary", "activity", "speaking", "error", "ping", "send_chat", "speak",
  "tool_approval", "tool_approval_resolved",
]);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Parse one text frame from the server. Returns null for malformed frames, unknown types (forward
 * compatible) and payloads that lack the fields the extension relies on.
 */
export function parseServerEvent(raw: string): ServerEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(value) || typeof value.type !== "string" || !KNOWN.has(value.type)) return null;
  const type = value.type as ServerEventType;
  const meeting_id = typeof value.meeting_id === "string" ? value.meeting_id : "";
  const data = value.data;
  switch (type) {
    case "ping":
      return { type, meeting_id, data };
    case "segment":
    case "segment_update":
      if (!isObj(data) || typeof data.text !== "string") return null;
      return { type, meeting_id, data: data as unknown as Segment };
    case "interaction":
    case "suggestion":
      if (!isObj(data) || typeof data.id !== "number") return null;
      return {
        type,
        meeting_id,
        data: {
          ...(data as unknown as Interaction),
          question: typeof data.question === "string" ? data.question : "",
          answer: typeof data.answer === "string" ? data.answer : "",
          sources: Array.isArray(data.sources) ? (data.sources as Interaction["sources"]) : [],
        },
      };
    case "send_chat":
      if (!isObj(data) || typeof data.text !== "string" || !data.text.trim()) return null;
      return { type, meeting_id, data: data as { text: string; interaction_id?: number } };
    case "speak":
      if (!isObj(data) || typeof data.wav_b64 !== "string" || !data.wav_b64) return null;
      return { type, meeting_id, data: data as { wav_b64: string; text?: string; interaction_id?: number } };
    case "error":
      return { type, meeting_id, data: { message: isObj(data) && typeof data.message === "string" ? data.message : "Unknown error" } };
    case "tool_approval": {
      if (!isObj(data) || typeof data.id !== "string" || !data.id) return null;
      const str = (k: string) => (typeof data[k] === "string" ? (data[k] as string) : undefined);
      return {
        type,
        meeting_id,
        data: {
          id: data.id,
          meeting_id: str("meeting_id") || meeting_id || undefined,
          tool: str("tool"),
          question: str("question") ?? "",
          query: str("query"),
          asker: str("asker"),
          channel: str("channel"),
          expires_at: str("expires_at"),
        },
      };
    }
    case "tool_approval_resolved":
      if (!isObj(data) || typeof data.id !== "string" || !data.id) return null;
      return { type, meeting_id, data: { id: data.id, decision: typeof data.decision === "string" ? data.decision : undefined } };
    default:
      if (!isObj(data)) return null;
      return { type, meeting_id, data } as ServerEvent;
  }
}

// ---------------------------------------------------------------- answer text helpers

export type AnswerPart = { kind: "text"; text: string } | { kind: "cite"; index: number };

/** Split an answer into text runs and `[n]` citation markers (also `[1, 2]` and `[1][2]`). */
export function splitCitations(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  const re = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer))) {
    if (m.index > last) parts.push({ kind: "text", text: answer.slice(last, m.index) });
    for (const n of m[1].split(",")) parts.push({ kind: "cite", index: parseInt(n.trim(), 10) });
    last = m.index + m[0].length;
  }
  if (last < answer.length) parts.push({ kind: "text", text: answer.slice(last) });
  return parts;
}

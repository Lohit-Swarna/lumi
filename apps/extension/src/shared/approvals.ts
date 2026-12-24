// Web-search approvals (contract v3, "Tool approvals") and the chat commands Lumi understands in the
// call. Pure helpers, unit-tested; the side panel renders them.

import type { ApprovalDecision, ToolApproval } from "./types";

export const APPROVAL_CHOICES: { decision: ApprovalDecision; label: string; hint: string }[] = [
  { decision: "once", label: "Allow once", hint: "Search for this question only" },
  { decision: "meeting", label: "This meeting", hint: "Search without asking for the rest of this meeting" },
  { decision: "always", label: "Always", hint: "Never ask again before searching the web" },
  { decision: "deny", label: "Don't", hint: "Answer without the web" },
];

export function isApprovalDecision(v: unknown): v is ApprovalDecision {
  return APPROVAL_CHOICES.some((c) => c.decision === v);
}

/** `Priya asked: "What's the venue's capacity?". Can I search the web for this?` */
export function approvalText(a: Pick<ToolApproval, "asker" | "question" | "query">): { lead: string; quote: string; ask: string } {
  const who = (a.asker ?? "").trim() || "Someone";
  let quote = (a.question || a.query || "").replace(/\s+/g, " ").trim().replace(/^["\u201c]+|["\u201d]+$/g, "");
  if (quote.length > 200) quote = `${quote.slice(0, 199).trimEnd()}\u2026`;
  return { lead: quote ? `${who} asked:` : `${who} asked a question.`, quote, ask: "Can I search the web for this?" };
}

/** Whole seconds left before `deadline` (never negative). */
export function secondsLeft(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** Commands people can type in the Meet chat. */
export const CHAT_COMMANDS: { command: string; detail: string }[] = [
  { command: "/recap", detail: "share a recap of the notes and action items so far" },
  { command: "/doc", detail: "draft a doc, e.g. /doc agenda for Friday" },
  { command: "/board", detail: "start a whiteboard, e.g. /board ideas for the offsite" },
];

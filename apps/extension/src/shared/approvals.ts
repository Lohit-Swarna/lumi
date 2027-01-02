// Web-search approvals (contract v3, "Tool approvals") and the chat commands Lumi understands in the
// call. Pure helpers, unit-tested; the side panel renders them.

import type { ApprovalDecision, ToolApproval } from "./types";

export const APPROVAL_CHOICES: { decision: ApprovalDecision; label: string; hint: string }[] = [
  { decision: "once", label: "Allow once", hint: "Search for this question only" },
  { decision: "meeting", label: "This meeting", hint: "Search without asking for the rest of this meeting" },
  { decision: "always", label: "Always", hint: "Never ask again before searching the web" },
  { decision: "deny", label: "Don't", hint: "Answer without the web" },
];

/** v4: what each kind of approval asks, and the label on its card. Unknown tools read like a generic action. */
export const APPROVAL_TOOLS: Record<string, { label: string; ask: string; thing: string }> = {
  web_search: { label: "Web search", ask: "Can I search the web for this?", thing: "search the web" },
  create_doc: { label: "New doc", ask: "Can I start a doc for this?", thing: "start a doc" },
  create_board: { label: "New whiteboard", ask: "Can I start a whiteboard for this?", thing: "start a whiteboard" },
  share_recap: { label: "Recap", ask: "Can I share a recap in the call?", thing: "share a recap" },
};

export function approvalTool(tool: string | undefined): { label: string; ask: string; thing: string } {
  return APPROVAL_TOOLS[tool || "web_search"] ?? { label: "Needs your OK", ask: "Is it OK if I do this?", thing: "do this" };
}

/** The four answers, with hints worded for the kind of approval. */
export function approvalChoices(tool: string | undefined): { decision: ApprovalDecision; label: string; hint: string }[] {
  if (!tool || tool === "web_search") return APPROVAL_CHOICES;
  const t = approvalTool(tool).thing;
  return [
    { decision: "once", label: "Allow once", hint: `Let Lumi ${t} this time` },
    { decision: "meeting", label: "This meeting", hint: `Let Lumi ${t} without asking for the rest of this meeting` },
    { decision: "always", label: "Always", hint: `Never ask again before Lumi will ${t}` },
    { decision: "deny", label: "Don't", hint: "Not this time" },
  ];
}

export function isApprovalDecision(v: unknown): v is ApprovalDecision {
  return APPROVAL_CHOICES.some((c) => c.decision === v);
}

/** `Priya asked: "What's the venue's capacity?". Can I search the web for this?` (wording per tool). */
export function approvalText(a: Pick<ToolApproval, "asker" | "question" | "query"> & { tool?: string }): { lead: string; quote: string; ask: string; label: string } {
  const who = (a.asker ?? "").trim() || "Someone";
  let quote = (a.question || a.query || "").replace(/\s+/g, " ").trim().replace(/^["\u201c]+|["\u201d]+$/g, "");
  if (quote.length > 200) quote = `${quote.slice(0, 199).trimEnd()}\u2026`;
  const tool = approvalTool(a.tool);
  const web = !a.tool || a.tool === "web_search";
  const lead = quote ? `${who} ${web ? "asked" : "said"}:` : web ? `${who} asked a question.` : `${who} asked for this.`;
  return { lead, quote, ask: tool.ask, label: tool.label };
}

/** Whole seconds left before `deadline` (never negative). */
export function secondsLeft(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** Commands people can type in the Meet chat. */
export const CHAT_COMMANDS: { command: string; detail: string }[] = [
  { command: "/summary", detail: "post the notes so far" },
  { command: "/actions", detail: "post the open action items" },
  { command: "/recap", detail: "draft the follow-up email for you to check and send (Lumi never sends it)" },
  { command: "/translate", detail: "translate the last few minutes, e.g. /translate hi" },
  { command: "/search", detail: "find where something was said earlier in this call" },
  { command: "/doc", detail: "draft a doc, e.g. /doc agenda for Friday" },
  { command: "/board", detail: "start a whiteboard, e.g. /board ideas for the offsite" },
];

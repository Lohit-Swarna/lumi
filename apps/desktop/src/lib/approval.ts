// "Can I search the web for this?" bubble (contract v3, tool approvals). Pure, unit-tested.
import type { ApprovalDecision, ToolApproval } from "./types";

export const APPROVAL_CHOICES: { decision: ApprovalDecision; label: string; hint: string }[] = [
  { decision: "once", label: "Allow once", hint: "Search for this question only" },
  { decision: "meeting", label: "This meeting", hint: "Search without asking for the rest of this meeting" },
  { decision: "always", label: "Always", hint: "Never ask again before searching the web" },
  { decision: "deny", label: "Don't", hint: "Answer without the web" },
];

export function isDecision(v: unknown): v is ApprovalDecision {
  return APPROVAL_CHOICES.some((c) => c.decision === v);
}

/** One line, quotes trimmed and capped so the bubble stays small. */
export function shortQuestion(q: string | null | undefined, max = 140): string {
  const t = (q ?? "").replace(/\s+/g, " ").trim().replace(/^["\u201c]+|["\u201d]+$/g, "");
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}\u2026` : t;
}

/** `Priya asked: "What's the venue's capacity?". Can I search the web for this?` */
export function approvalText(a: Pick<ToolApproval, "asker" | "question" | "query">): { lead: string; quote: string; ask: string; full: string } {
  const who = (a.asker ?? "").trim() || "Someone";
  const quote = shortQuestion(a.question || a.query);
  const lead = `${who} asked:`;
  const ask = "Can I search the web for this?";
  const full = quote ? `${lead} \u201c${quote}\u201d. ${ask}` : `${who} asked a question. ${ask}`;
  return { lead, quote, ask, full };
}

/** Keyboard on the approval bubble: Escape is "Don't". Enter is left to the focused button. */
export function approvalKey(key: string): ApprovalDecision | null {
  return key === "Escape" ? "deny" : null;
}

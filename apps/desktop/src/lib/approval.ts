// "Can I …?" bubble before Lumi uses a tool (contract v3 tool approvals; v4 adds kinds:
// web_search, create_doc, create_board, share_recap). Pure, unit-tested.
import type { ApprovalDecision, ToolApproval, ToolKind } from "./types";

/** Words per kind: the chip, the question, and what "Don't" means. */
export const TOOL_WORDS: Record<ToolKind, { chip: string; ask: string; deny: string; once: string; meeting: string; always: string }> = {
  web_search: {
    chip: "Web search",
    ask: "Can I search the web for this?",
    deny: "Answer without the web",
    once: "Search for this question only",
    meeting: "Search without asking for the rest of this meeting",
    always: "Never ask again before searching the web",
  },
  create_doc: {
    chip: "New doc",
    ask: "Can I start a doc for this?",
    deny: "Don't start a doc",
    once: "Start this doc only",
    meeting: "Start docs without asking for the rest of this meeting",
    always: "Never ask again before starting a doc",
  },
  create_board: {
    chip: "Whiteboard",
    ask: "Can I put this on a whiteboard?",
    deny: "Don't make a whiteboard",
    once: "Make this whiteboard only",
    meeting: "Make whiteboards without asking for the rest of this meeting",
    always: "Never ask again before making a whiteboard",
  },
  share_recap: {
    chip: "Recap",
    ask: "Can I post a recap in the call?",
    deny: "Don't post it",
    once: "Post this recap only",
    meeting: "Post recaps without asking for the rest of this meeting",
    always: "Never ask again before posting a recap",
  },
};

export function toolKind(tool: string | null | undefined): ToolKind {
  return tool && tool in TOOL_WORDS ? (tool as ToolKind) : "web_search";
}

export const APPROVAL_CHOICES: { decision: ApprovalDecision; label: string; hint: string }[] = [
  { decision: "once", label: "Allow once", hint: TOOL_WORDS.web_search.once },
  { decision: "meeting", label: "This meeting", hint: TOOL_WORDS.web_search.meeting },
  { decision: "always", label: "Always", hint: TOOL_WORDS.web_search.always },
  { decision: "deny", label: "Don't", hint: TOOL_WORDS.web_search.deny },
];

/** The four answers, with hints worded for this kind of action. */
export function approvalChoices(tool?: string | null): { decision: ApprovalDecision; label: string; hint: string }[] {
  const w = TOOL_WORDS[toolKind(tool)];
  return APPROVAL_CHOICES.map((c) => ({ ...c, hint: w[c.decision === "deny" ? "deny" : c.decision] }));
}

export function isDecision(v: unknown): v is ApprovalDecision {
  return APPROVAL_CHOICES.some((c) => c.decision === v);
}

/** One line, quotes trimmed and capped so the bubble stays small. */
export function shortQuestion(q: string | null | undefined, max = 140): string {
  const t = (q ?? "").replace(/\s+/g, " ").trim().replace(/^["\u201c]+|["\u201d]+$/g, "");
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}\u2026` : t;
}

/** `Priya asked: "What's the venue's capacity?". Can I search the web for this?` */
export function approvalText(a: Pick<ToolApproval, "asker" | "question" | "query"> & { tool?: string | null }): {
  lead: string;
  quote: string;
  ask: string;
  full: string;
  chip: string;
} {
  const w = TOOL_WORDS[toolKind(a.tool)];
  const who = (a.asker ?? "").trim() || "Someone";
  const quote = shortQuestion(a.question || a.query);
  const lead = `${who} asked:`;
  const ask = w.ask;
  const asked = toolKind(a.tool) === "web_search" ? "asked a question" : "asked for this";
  const full = quote ? `${lead} \u201c${quote}\u201d. ${ask}` : `${who} ${asked}. ${ask}`;
  return { lead, quote, ask, full, chip: w.chip };
}

/** Keyboard on the approval bubble: Escape is "Don't". Enter is left to the focused button. */
export function approvalKey(key: string): ApprovalDecision | null {
  return key === "Escape" ? "deny" : null;
}

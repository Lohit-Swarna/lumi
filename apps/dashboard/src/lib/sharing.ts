/**
 * Sharing meeting notes (docs/integrations/sharing.md). Markdown and Google Docs stay on this computer:
 * the notes are copied and, for Google Docs, a new document opens in the browser for the person to paste
 * into, so Lumi needs no Google permission for it. The other places go through the engine, always after a
 * preview the person has seen.
 */
import type { ShareConnection, ShareKind, SharePart, ShareTarget } from "./types";

export interface TargetInfo {
  id: ShareTarget;
  label: string;
  /** what the menu says it does */
  action: string;
  kind: "copy" | ShareKind;
}

export const SHARE_TARGETS: TargetInfo[] = [
  { id: "markdown", label: "Markdown", action: "Copy as Markdown", kind: "copy" },
  { id: "google_docs", label: "Google Docs", action: "Copy into a new Google Doc", kind: "copy" },
  { id: "slack", label: "Slack", action: "Post to Slack", kind: "message" },
  { id: "discord", label: "Discord", action: "Post to Discord", kind: "message" },
  { id: "notion", label: "Notion", action: "Save as a Notion page", kind: "page" },
  { id: "confluence", label: "Confluence", action: "Save as a Confluence page", kind: "page" },
  { id: "linear", label: "Linear", action: "Action items to Linear", kind: "tasks" },
  { id: "jira", label: "Jira", action: "Action items to Jira", kind: "tasks" },
  { id: "github", label: "GitHub Issues", action: "Action items to GitHub", kind: "tasks" },
  { id: "todoist", label: "Todoist", action: "Action items to Todoist", kind: "tasks" },
  { id: "asana", label: "Asana", action: "Action items to Asana", kind: "tasks" },
  { id: "trello", label: "Trello", action: "Action items to Trello", kind: "tasks" },
  { id: "clickup", label: "ClickUp", action: "Action items to ClickUp", kind: "tasks" },
  { id: "hubspot", label: "HubSpot", action: "Log in HubSpot", kind: "crm" },
  { id: "salesforce", label: "Salesforce", action: "Log in Salesforce", kind: "crm" },
  { id: "webhook", label: "Webhook", action: "Send to a webhook", kind: "webhook" },
];

/** How Settings > Sharing groups the places, in this order. */
export const KIND_GROUPS: { kind: ShareKind; title: string; line: string }[] = [
  { kind: "message", title: "Chat", line: "Posts the notes to one channel." },
  { kind: "page", title: "Docs and wikis", line: "Saves each meeting as a page." },
  { kind: "tasks", title: "Task tools", line: "Turns action items into tasks." },
  { kind: "crm", title: "CRM", line: "Logs the meeting on your CRM." },
  { kind: "webhook", title: "Automation", line: "Sends the notes as data to Zapier, Make or your own app." },
];

export const PART_LABELS: [SharePart, string][] = [
  ["summary", "Summary"],
  ["decisions", "Decisions"],
  ["action_items", "Action items"],
  ["questions", "Open questions"],
  ["notes", "Live notes"],
  ["docs", "Docs and whiteboards"],
  ["transcript", "Transcript"],
];

export const GOOGLE_DOCS_NEW = "https://docs.new";

export function targetInfo(id: ShareTarget): TargetInfo {
  return SHARE_TARGETS.find((t) => t.id === id) ?? SHARE_TARGETS[0];
}

/** The apps in the menu: the two local ones always, the others once they're set up in Settings > Sharing. */
export function menuTargets(connections: ShareConnection[] | undefined): { ready: TargetInfo[]; notSetUp: TargetInfo[] } {
  const connected = new Set((connections ?? []).filter((c) => c.connected).map((c) => c.id as ShareTarget));
  const ready = SHARE_TARGETS.filter((t) => t.kind === "copy" || connected.has(t.id));
  const notSetUp = SHARE_TARGETS.filter((t) => t.kind !== "copy" && !connected.has(t.id));
  return { ready, notSetUp };
}

/** Copy text (and, where the browser allows it, formatted HTML so a paste into Google Docs keeps headings and lists). */
export async function copyToClipboard(text: string, html?: string): Promise<void> {
  const clip = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (html && clip && typeof ClipboardItem !== "undefined" && "write" in clip) {
    try {
      await clip.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      return;
    } catch {
      /* fall back to plain text */
    }
  }
  if (clip?.writeText) {
    await clip.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("Copying isn't allowed here");
}

export function openGoogleDoc(): void {
  window.open(GOOGLE_DOCS_NEW, "_blank", "noopener,noreferrer");
}

/** "Sent to Slack #team", "3 tasks in Linear team ENG": one line of a meeting's share history. */
export function shareLine(e: { label: string; destination: string; count: number | null }): string {
  if (e.count && e.count > 0) return `${e.count} task${e.count === 1 ? "" : "s"} in ${e.destination}`;
  return `Sent to ${e.destination || e.label}`;
}

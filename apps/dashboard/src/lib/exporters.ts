/** Client-side exports, used for "Copy" buttons and for downloads in demo mode. */
import { clock, meetingTitle, platformLabel, when } from "./format";
import { escapeHtml, markdownToHtml } from "./markdown";
import type { Artifact, ExportFormat, Meeting, MeetingDetail, Segment, Summary, WorkItem } from "./types";
import { normalizeBoard, notesByGroup } from "./whiteboard";
import { itemLine } from "./workItems";

export function summaryMarkdown(summary: Summary, meeting?: Meeting): string {
  const out: string[] = [`# ${summary.title || (meeting ? meetingTitle(meeting) : "Meeting summary")}`, ""];
  if (meeting) out.push(`_${platformLabel(meeting.platform)} · ${when(meeting.started_at ?? meeting.created_at)}_`, "");
  if (summary.overview) out.push("## Overview", "", summary.overview, "");
  const list = (title: string, items: string[] | undefined) => {
    if (!items?.length) return;
    out.push(`## ${title}`, "", ...items.map((x) => `- ${x}`), "");
  };
  list("Key points", summary.key_points);
  list("Decisions", summary.decisions);
  if (summary.action_items.length) {
    out.push("## Action items", "", "| Owner | Task | Due |", "| --- | --- | --- |");
    for (const a of summary.action_items) out.push(`| ${a.owner || "Unassigned"} | ${a.task.replace(/\|/g, "\\|")} | ${a.due || ""} |`);
    out.push("");
  }
  list("Open questions", summary.open_questions);
  if (summary.topics?.length) out.push("## Topics", "", summary.topics.join(", "), "");
  return out.join("\n").trimEnd() + "\n";
}

export function transcriptText(segments: Segment[], opts: { translations?: boolean } = {}): string {
  return segments
    .map((s) => {
      const line = `[${clock(s.offset_s)}] ${s.speaker}${s.source === "chat" ? " (chat)" : ""}: ${s.text}`;
      return opts.translations && s.translation ? `${line}\n    ${s.translation}` : line;
    })
    .join("\n");
}

function srtTime(sec: number): string {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

export function transcriptSrt(segments: Segment[]): string {
  return segments
    .filter((s) => s.source !== "chat")
    .map((s, i) => `${i + 1}\n${srtTime(s.offset_s)} --> ${srtTime(s.offset_s + Math.max(1, s.duration_s))}\n${s.speaker}: ${s.text}\n`)
    .join("\n");
}

export function meetingMarkdown(d: MeetingDetail): string {
  const parts: string[] = [];
  if (d.meeting.summary) parts.push(summaryMarkdown(d.meeting.summary, d.meeting));
  else parts.push(`# ${meetingTitle(d.meeting)}\n`);
  parts.push("## Transcript\n");
  parts.push(d.segments.map((s) => `**${s.speaker}** \`${clock(s.offset_s)}\` ${s.text}`).join("\n\n"));
  return parts.join("\n") + "\n";
}

export function exportMeeting(d: MeetingDetail, format: ExportFormat): { body: string; type: string } {
  switch (format) {
    case "md":
      return { body: meetingMarkdown(d), type: "text/markdown" };
    case "txt":
      return { body: transcriptText(d.segments, { translations: true }) + "\n", type: "text/plain" };
    case "srt":
      return { body: transcriptSrt(d.segments), type: "application/x-subrip" };
    case "json":
      return { body: JSON.stringify(d, null, 2), type: "application/json" };
  }
}

// ------------------------------------------------------------------ v3: the whole meeting page

/** Everything on a meeting's page: the detail (notes, action items, transcript) plus its docs and whiteboards. */
export interface MeetingPage {
  detail: MeetingDetail;
  artifacts: Artifact[];
}

const itemsOf = (d: MeetingDetail): WorkItem[] => d.action_items ?? d.meeting.action_items ?? [];
const notesOf = (d: MeetingDetail): string => d.notes || d.meeting.notes || "";

/** Shift markdown headings down so a doc's "# Title" nests under the page's sections. */
function nestHeadings(md: string, by: number): string {
  return md.replace(/^(#{1,6})(\s)/gm, (_, h: string, sp: string) => `${"#".repeat(Math.min(6, h.length + by))}${sp}`);
}

function readyArtifacts(list: Artifact[], kind: Artifact["kind"]): Artifact[] {
  return list.filter((a) => a.kind === kind).slice().sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
}

export function meetingPageMarkdown({ detail: d, artifacts }: MeetingPage): string {
  const m = d.meeting;
  const out: string[] = [`# ${meetingTitle(m)}`, "", `_${platformLabel(m.platform)} · ${when(m.started_at ?? m.created_at)}_`, ""];
  if (m.summary?.overview) out.push("## Summary", "", m.summary.overview, "");
  const notes = notesOf(d).trim();
  out.push("## Notes", "", notes ? nestHeadings(notes, 2) : "_No notes._", "");
  const items = itemsOf(d);
  out.push("## Action items", "");
  if (items.length) out.push(...items.map((i) => `- [${i.done ? "x" : " "}] ${itemLine(i)}`));
  else out.push("_No action items._");
  out.push("");
  for (const a of readyArtifacts(artifacts, "doc")) {
    out.push(`## Doc: ${a.title || "Untitled doc"}`, "");
    out.push(a.content?.markdown?.trim() ? nestHeadings(a.content.markdown.trim(), 2) : "_Empty._", "");
  }
  for (const a of readyArtifacts(artifacts, "whiteboard")) {
    out.push(`## Whiteboard: ${a.title || "Untitled whiteboard"}`, "");
    const groups = notesByGroup(normalizeBoard(a.content));
    if (!groups.length) out.push("_No notes._", "");
    for (const g of groups) {
      out.push(`### ${g.group || "Other notes"}`, "");
      out.push(...(g.notes.length ? g.notes.map((n) => `- ${n.text.replace(/\s*\n\s*/g, " ")}`) : ["_Empty._"]), "");
    }
  }
  out.push("## Transcript", "");
  out.push(d.segments.length ? d.segments.map((s) => `**${s.speaker}** \`${clock(s.offset_s)}\` ${s.text}`).join("\n\n") : "_No transcript._");
  return out.join("\n").trimEnd() + "\n";
}

export function meetingPageHtml({ detail: d, artifacts }: MeetingPage): string {
  const m = d.meeting;
  const e = escapeHtml;
  const title = meetingTitle(m);
  const parts: string[] = [];
  parts.push(`<h1>${e(title)}</h1>`, `<p class="meta">${e(platformLabel(m.platform))} · ${e(when(m.started_at ?? m.created_at))}</p>`);
  if (m.summary?.overview) parts.push("<h2>Summary</h2>", `<p>${e(m.summary.overview)}</p>`);
  const notes = notesOf(d).trim();
  parts.push("<h2>Notes</h2>", notes ? markdownToHtml(notes, 2) : "<p><em>No notes.</em></p>");
  const items = itemsOf(d);
  parts.push("<h2>Action items</h2>");
  parts.push(
    items.length
      ? `<ul class="tasks">${items.map((i) => `<li><input type="checkbox" disabled${i.done ? " checked" : ""}> ${e(i.text)}${i.owner || i.due ? ` <span class="meta">(${e([i.owner, i.due].filter(Boolean).join(", "))})</span>` : ""}</li>`).join("")}</ul>`
      : "<p><em>No action items.</em></p>",
  );
  for (const a of readyArtifacts(artifacts, "doc")) {
    parts.push(`<section class="doc"><h2>Doc: ${e(a.title || "Untitled doc")}</h2>`, a.content?.markdown?.trim() ? markdownToHtml(a.content.markdown, 2) : "<p><em>Empty.</em></p>", "</section>");
  }
  for (const a of readyArtifacts(artifacts, "whiteboard")) {
    parts.push(`<section class="board"><h2>Whiteboard: ${e(a.title || "Untitled whiteboard")}</h2>`);
    for (const g of notesByGroup(normalizeBoard(a.content)))
      parts.push(`<h3>${e(g.group || "Other notes")}</h3>`, g.notes.length ? `<ul>${g.notes.map((n) => `<li>${e(n.text)}</li>`).join("")}</ul>` : "<p><em>Empty.</em></p>");
    parts.push("</section>");
  }
  parts.push("<h2>Transcript</h2>");
  parts.push(
    d.segments.length
      ? `<dl class="transcript">${d.segments.map((s) => `<dt>${e(s.speaker)} <span class="meta">${clock(s.offset_s)}</span></dt><dd>${e(s.text)}</dd>`).join("")}</dl>`
      : "<p><em>No transcript.</em></p>",
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
<style>
body{font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#17161b}
h1{font-size:26px;margin-bottom:4px}h2{margin-top:36px;border-bottom:1px solid #e6e4df;padding-bottom:4px}
.meta{color:#5f5d69;font-size:13px}ul.tasks{list-style:none;padding-left:0}
blockquote{border-left:3px solid #d6d3cc;margin-left:0;padding-left:12px;color:#5f5d69}
code{background:#f4f4f1;padding:1px 4px;border-radius:4px}pre code{display:block;padding:10px}
dt{font-weight:600;margin-top:10px}dd{margin-left:0}
</style>
</head>
<body>
${parts.join("\n")}
<p class="meta">Exported from Lumi.</p>
</body>
</html>
`;
}

/** The recap Lumi would share: notes so far plus open action items (used when the server can't write one). */
export function recapText(d: MeetingDetail): string {
  const out: string[] = [`Recap: ${meetingTitle(d.meeting)}`];
  const notes = notesOf(d).trim();
  if (notes) out.push("", "Notes so far:", notes);
  else if (d.meeting.summary?.overview) out.push("", d.meeting.summary.overview);
  const items = itemsOf(d);
  if (items.length) out.push("", "Action items:", ...items.map((i) => `- [${i.done ? "x" : " "}] ${itemLine(i)}`));
  if (!notes && !items.length && !d.meeting.summary) out.push("", "Nothing to recap yet.");
  return out.join("\n");
}

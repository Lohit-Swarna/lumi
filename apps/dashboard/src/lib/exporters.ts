/** Client-side exports, used for "Copy" buttons and for downloads in demo mode. */
import { clock, meetingTitle, platformLabel, when } from "./format";
import type { ExportFormat, Meeting, MeetingDetail, Segment, Summary } from "./types";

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

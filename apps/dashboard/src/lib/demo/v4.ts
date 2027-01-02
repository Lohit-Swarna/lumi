/**
 * Demo data for the v4 endpoints: search across meetings, the recap email, the signed-in account and the
 * screen descriptions. Pure functions over the demo state, unit tested.
 */
import { recapText } from "../exporters";
import { meetingTitle } from "../format";
import type { AccountStatus, Artifact, MeetingDetail, RecapEmail, SearchHit, Segment } from "../types";

export const DEMO_ACCOUNT: AccountStatus = {
  account: { provider: "google", sub: "demo-1", email: "priya.raman@harborpine.example", name: "Priya Raman", picture: "" },
  calendar: { connected: true, provider: "google", last_sync: new Date(Date.now() - 3 * 60_000).toISOString(), error: null },
};

const words = (q: string) => [...new Set(q.toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, "")).filter((w) => w.length >= 2))];

/** About `max` characters of `text` around the first matching word. */
export function snippetAround(text: string, ws: string[], max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const low = flat.toLowerCase();
  const at = Math.min(...ws.map((w) => low.indexOf(w)).filter((i) => i >= 0), flat.length);
  const start = Math.max(0, Math.min(at - Math.floor(max / 3), flat.length - max));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + max).trim()}${start + max < flat.length ? "…" : ""}`;
}

/** GET /api/search over transcripts, notes, action items and docs. Every word must appear. */
export function demoSearch(details: MeetingDetail[], artifacts: Artifact[], q: string, limit = 50): SearchHit[] {
  const ws = words(q);
  if (!ws.length) return [];
  const hits: (SearchHit & { score: number })[] = [];
  const consider = (d: MeetingDetail, kind: SearchHit["kind"], text: string, offset: number | null) => {
    const low = text.toLowerCase();
    if (!ws.every((w) => low.includes(w))) return;
    const score = ws.reduce((n, w) => n + low.split(w).length - 1, 0);
    hits.push({ meeting_id: d.meeting.id, title: meetingTitle(d.meeting), date: d.meeting.started_at ?? d.meeting.created_at, kind, offset_s: offset, snippet: snippetAround(text, ws), score });
  };
  for (const d of details) {
    for (const s of d.segments) if (s.source !== "assistant") consider(d, "transcript", s.source === "screen" ? `On the screen: ${s.text}` : `${s.speaker}: ${s.text}`, s.offset_s);
    for (const line of (d.notes ?? "").split("\n")) if (line.trim()) consider(d, "notes", line.replace(/^[-*#\s]+/, ""), null);
    for (const i of d.action_items ?? []) consider(d, "action_item", `${i.owner ? `${i.owner}: ` : ""}${i.text}`, null);
    for (const a of artifacts) if (a.meeting_id === d.meeting.id && a.kind === "doc") for (const line of (a.content.markdown ?? "").split("\n")) if (line.trim()) consider(d, "doc", `${a.title}: ${line.replace(/^[-*#\s]+/, "")}`, null);
  }
  return hits
    .sort((a, b) => b.score - a.score || b.date.localeCompare(a.date))
    .slice(0, limit)
    .map(({ score: _score, ...h }) => h);
}

/** Demo addresses: "Priya Raman" -> priya.raman@harborpine.example. */
export function demoEmail(name: string): string {
  return `${name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "")}@harborpine.example`;
}

/** GET /api/meetings/{id}/recap-email: everyone who was in the meeting, except Lumi and the signed-in user. */
export function demoRecapEmail(d: MeetingDetail, ownerEmail = DEMO_ACCOUNT.account!.email): RecapEmail {
  const names = new Set([...(d.meeting.participants ?? []), ...d.segments.filter((s) => s.source === "audio" || s.source === "chat").map((s) => s.speaker)]);
  names.delete(d.meeting.bot_name);
  names.delete("You");
  const to = [...names].filter(Boolean).map(demoEmail).filter((e) => e !== ownerEmail);
  const subject = `Recap: ${meetingTitle(d.meeting)}`;
  const body = recapText(d).replace(/^Recap: .*\n+/, "");
  const e = encodeURIComponent;
  return {
    to,
    subject,
    body,
    compose: {
      gmail: `https://mail.google.com/mail/?view=cm&fs=1&to=${e(to.join(","))}&su=${e(subject)}&body=${e(body)}`,
      outlook: `https://outlook.office.com/mail/deeplink/compose?to=${e(to.join(","))}&subject=${e(subject)}&body=${e(body)}`,
      mailto: `mailto:${to.map(e).join(",")}?subject=${e(subject)}&body=${e(body)}`,
    },
  };
}

/** A described slide in a finished demo meeting, so the transcript shows how screen lines look. */
export function addDemoScreens(details: MeetingDetail[]): void {
  const d = details.find((x) => x.meeting.status === "ended" && x.segments.length > 4);
  if (!d || d.segments.some((s) => s.source === "screen")) return;
  const at = d.segments[Math.floor(d.segments.length / 2)];
  const seg: Segment = {
    id: 990001,
    meeting_id: d.meeting.id,
    created_at: at.created_at,
    offset_s: at.offset_s + 1,
    duration_s: 0,
    speaker: "Screen",
    source: "screen",
    text: "A shared slide titled “Spring launch plan” with three columns: Before, On the night and After. Before lists the catalog proof and the early-access invites.",
    language: "",
    translation: "",
  };
  const i = d.segments.indexOf(at) + 1;
  d.segments.splice(i, 0, seg);
}

/**
 * Demo data and logic for v3 ("work like Claude Meetings"): live action items, docs and whiteboards,
 * upcoming calendar events, and answers about past meetings. Every name and conversation is fictional.
 */
import { meetingTitle } from "../format";
import type { Artifact, ArtifactKind, BoardNote, CalendarEvent, MeetingDetail, MemoryAnswer, MemoryCitation, WorkItem } from "../types";
import { BOARD_W, LABEL_H, NOTE_H, NOTE_W } from "../whiteboard";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const iso = (t: number) => new Date(t).toISOString();

export const LIVE_ID = "a1f3c9d2";

const item = (id: string, text: string, owner: string, due: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, text, owner, due, done: false, source: "lumi", edited: false, ...extra });

/** Give each fixture meeting its v3 fields: action items, the notes lock and outside guests. */
export function decorateDetails(details: MeetingDetail[]): void {
  for (const d of details) {
    const m = d.meeting;
    let items: WorkItem[] = [];
    if (m.id === LIVE_ID) {
      items = [
        item("a-live-1", "Confirm the Riverside Hall booking for the 14th", "Sam Okafor", "Friday"),
        item("a-live-2", "Approve the catalog proof with Pressworks", "Lena Fischer", "End of month"),
        item("a-live-3", "Ask Northwind which product photos they want for the stores", "Diego Alvarez", "", { source: "you" }),
      ];
    } else if (m.summary) {
      const old = Date.now() - Date.parse(m.started_at ?? m.created_at) > 2 * DAY;
      items = m.summary.action_items.map((a, i) => item(`a-${m.id}-${i + 1}`, a.task, a.owner, a.due, { done: old && i === 0 }));
    }
    m.action_items = items;
    m.notes_locked = false;
    m.notes = d.notes;
    if (m.id === "c42d8e17") {
      m.guests = ["Marcus Lee", "Hanna Berg"];
      m.guest_mode = "notes_only";
    } else {
      m.guests = [];
      m.guest_mode = "notes_only";
    }
    m.tool_grants = {};
    d.action_items = items;
    d.notes_locked = false;
  }
}

// ------------------------------------------------------------------ whiteboards

/** Lay notes out in their group's column, top to bottom. */
export function layoutBoard(groups: string[], cards: [group: string, text: string, color?: string][]): BoardNote[] {
  const colW = BOARD_W / Math.max(1, groups.length);
  const counts = new Map<string, number>();
  return cards.map(([group, text, color], i) => {
    const gi = Math.max(0, groups.indexOf(group));
    const k = counts.get(group) ?? 0;
    counts.set(group, k + 1);
    const jitter = ((i * 37) % 15) - 7;
    return { id: `n${i + 1}`, text, group, color: color ?? "yellow", x: Math.round(gi * colW + (colW - NOTE_W) / 2 + jitter), y: LABEL_H + 8 + k * (NOTE_H + 16) };
  });
}

const RUN_OF_SHOW = `# Launch evening run of show

**Goal:** a relaxed evening where guests can try on the collection, with a livestream for everyone who can't come.

## Timing
- 18:00 Doors open, drinks at the two bars
- 18:45 Priya welcomes everyone from the stage, and the livestream starts
- 19:00 Lena walks through the catalog and the new jackets
- 19:30 Try-on corners open; Northwind's store team answers questions
- 21:00 Doors close

## Steps
1. Confirm the booking with Riverside Hall (Sam, Friday)
2. Test the livestream over the hall's wired connection
3. Print name cards for the press table

## Open questions
- Do we sell on the night, or only take pre-orders?
- Is the livestream public, or invite-only?
`;

const SCOPE_DOC = `# Spring launch scope

## Agreed
- [x] The launch moves from the 7th to the 14th
- [ ] Book Riverside Hall for the evening
- [ ] Early-access invites out by Jan 20

## Not decided yet
- Selling at the event, or only taking pre-orders
- A public livestream, or invite-only

> The printed catalogs have to be at the hall before the doors open.
`;

export function buildArtifacts(now = Date.now()): Artifact[] {
  const board = ["Options", "Pros", "Open questions"];
  return [
    {
      id: "art_live_doc",
      meeting_id: LIVE_ID,
      kind: "doc",
      title: "Launch evening run of show",
      status: "ready",
      request: "draft a run of show for the launch evening",
      requested_by: "Priya Raman",
      created_at: iso(now - 9 * MIN),
      updated_at: iso(now - 4 * MIN),
      version: 2,
      error: "",
      content: { markdown: RUN_OF_SHOW },
    },
    {
      id: "art_live_board",
      meeting_id: LIVE_ID,
      kind: "whiteboard",
      title: "Venue options",
      status: "ready",
      request: "put the venue options on a whiteboard",
      requested_by: "Sam Okafor",
      created_at: iso(now - 12 * MIN),
      updated_at: iso(now - 11 * MIN),
      version: 1,
      error: "",
      content: {
        groups: board,
        notes: layoutBoard(board, [
          ["Options", "Riverside Hall"],
          ["Options", "Our own shop floor (too small)", "red"],
          ["Options", "The brewery rooftop on Dock Street", "blue"],
          ["Pros", "Riverside Hall holds 200 standing, so most of the list fits", "green"],
          ["Pros", "The hall has a wired connection for the livestream", "green"],
          ["Open questions", "What do we do if it rains on the rooftop?", "violet"],
          ["Open questions", "Who signs the contract?", "violet"],
        ]),
      },
    },
    {
      id: "art_roadmap_doc",
      meeting_id: "b7e21f04",
      kind: "doc",
      title: "Spring launch scope",
      status: "ready",
      request: "write up the launch plan we agreed",
      requested_by: "Priya Raman",
      created_at: iso(now - DAY - 2 * HOUR + 40 * MIN),
      updated_at: iso(now - DAY - 2 * HOUR + 44 * MIN),
      version: 1,
      error: "",
      content: { markdown: SCOPE_DOC },
    },
  ];
}

/** What Lumi "drafts" in the demo from a request and the conversation so far. */
export function draftFor(kind: ArtifactKind, request: string, d: MeetingDetail): { title: string; content: Artifact["content"] } {
  const clean = request.trim().replace(/^(please\s+)?(draft|write|start|make|create|put)\s+(a|an|the)?\s*/i, "").replace(/\s+on a whiteboard$/i, "");
  const title = clean ? clean.charAt(0).toUpperCase() + clean.slice(1, 60) : kind === "doc" ? "Meeting doc" : "Meeting board";
  const said = d.segments.filter((s) => s.source !== "assistant").slice(-6);
  if (kind === "doc") {
    const items = d.action_items ?? d.meeting.action_items ?? [];
    const md = [
      `# ${title}`,
      "",
      `Drafted by ${d.meeting.bot_name} from what was said in “${meetingTitle(d.meeting)}”.`,
      "",
      "## What we discussed",
      ...(said.length ? said.map((s) => `- ${s.speaker}: ${s.text}`) : ["- Nothing has been said yet."]),
      "",
      "## Next steps",
      ...(items.length ? items.map((i) => `- [${i.done ? "x" : " "}] ${i.text}${i.owner ? ` (${i.owner})` : ""}`) : ["- [ ] Agree on owners and dates"]),
      "",
    ].join("\n");
    return { title, content: { markdown: md } };
  }
  const groups = ["Ideas", "Concerns", "Next steps"];
  const notes = layoutBoard(groups, [
    ...said.slice(0, 3).map((s): [string, string] => ["Ideas", s.text.length > 70 ? `${s.text.slice(0, 67)}…` : s.text]),
    ["Concerns", "What could go wrong?", "red"],
    ["Next steps", "Pick an owner", "green"],
  ]);
  return { title, content: { groups, notes } };
}

/** Apply a revision request to a draft (the demo appends what was asked). */
export function reviseContent(a: Artifact, request: string): Artifact["content"] {
  if (a.kind === "doc") return { markdown: `${(a.content.markdown ?? "").trimEnd()}\n\n## Update\n- ${request.trim().replace(/^./, (c) => c.toUpperCase())}\n` };
  const groups = a.content.groups?.length ? a.content.groups : ["Notes"];
  const notes = [...(a.content.notes ?? [])];
  const col = groups.length - 1;
  const inCol = notes.filter((n) => n.group === groups[col]).length;
  notes.push({ id: `n${Date.now().toString(36)}`, text: request.trim().slice(0, 80), group: groups[col], color: "violet", x: Math.round(col * (BOARD_W / groups.length) + (BOARD_W / groups.length - NOTE_W) / 2), y: Math.min(800 - NOTE_H, LABEL_H + 8 + inCol * (NOTE_H + 16)) });
  return { groups, notes };
}

// ------------------------------------------------------------------ calendar

export function buildCalendar(now = Date.now()): CalendarEvent[] {
  const at = (ms: number) => {
    const d = new Date(now + ms);
    d.setMinutes(d.getMinutes() < 30 ? 30 : 0, 0, 0);
    if (d.getTime() < now + ms - 30 * MIN) d.setHours(d.getHours() + 1);
    return d.getTime();
  };
  const ev = (key: string, title: string, start: number, app: string, attendees: string[], has_guests: boolean, url = ""): CalendarEvent => ({
    uid: `${key}@demo`,
    key,
    title,
    start: iso(start),
    end: iso(start + 30 * MIN),
    url,
    app,
    attendees,
    has_guests,
    lumi: "auto",
  });
  return [
    ev("evt-design-review", "Design review", at(2 * HOUR), "teams", ["priya.raman@harborpine.example", "lena.fischer@harborpine.example"], false, "https://teams.microsoft.com/l/meetup-join/19%3ameeting_design"),
    ev("evt-acme-pilot", "Northwind pilot check-in", at(DAY + HOUR), "google_meet", ["priya.raman@harborpine.example", "marcus.lee@northwind.example", "hanna.berg@northwind.example"], true, "https://meet.google.com/pqr-stuv-wxy"),
    ev("evt-1on1-sam", "1:1 with Sam", at(DAY + 4 * HOUR), "zoom", ["sam.okafor@harborpine.example"], false),
    ev("evt-weekly-sync", "Weekly launch sync", at(7 * DAY - 19 * MIN), "google_meet", ["priya.raman@harborpine.example", "sam.okafor@harborpine.example", "lena.fischer@harborpine.example", "diego.alvarez@harborpine.example"], false, "https://meet.google.com/abc-defg-hij"),
  ];
}

// ------------------------------------------------------------------ asking about past meetings

const STOP = new Set("a an and are as at be but by can did do does for from had has have how i in is it its me my of on or our so that the their them then there these they this to us was we were what when where which who why will with you your about any anything decide decided said say tell".split(" "));

/** Content words of a question, cut to a simple stem so "booking" finds "book". */
export function keywords(q: string): string[] {
  const words = (q.toLowerCase().match(/[a-z0-9äöüéèáíóúñ]+/g) ?? []).filter((w) => w.length > 2 && !STOP.has(w));
  return [...new Set(words.map((w) => (w.length > 5 ? w.replace(/(ing|ed|es|s)$/, "") : w)))];
}

interface Passage {
  meeting_id: string;
  title: string;
  date: string;
  offset_s: number | null;
  text: string;
  who: string;
}

function passages(d: MeetingDetail): Passage[] {
  const m = d.meeting;
  const base = { meeting_id: m.id, title: meetingTitle(m), date: m.started_at ?? m.created_at };
  const out: Passage[] = d.segments.filter((s) => s.source !== "assistant").map((s) => ({ ...base, offset_s: s.offset_s, text: s.translation || s.text, who: s.speaker }));
  for (const line of (d.notes ?? "").split("\n").map((l) => l.replace(/^[-*]\s*/, "").trim()).filter(Boolean)) out.push({ ...base, offset_s: null, text: line, who: "Notes" });
  if (m.summary) for (const t of [m.summary.overview, ...m.summary.decisions, ...m.summary.key_points]) if (t) out.push({ ...base, offset_s: null, text: t, who: "Summary" });
  for (const i of d.action_items ?? m.action_items ?? []) out.push({ ...base, offset_s: null, text: `${i.text}${i.owner ? ` (${i.owner}${i.due ? `, ${i.due}` : ""})` : ""}`, who: "Action item" });
  return out;
}

/** Keyword search over transcripts, notes, summaries and action items; answers only from what it finds. */
export function memoryAnswer(question: string, details: MeetingDetail[], opts: { meeting_ids?: string[]; days?: number } = {}, now = Date.now()): MemoryAnswer {
  const words = keywords(question);
  const pool = details.filter((d) => {
    if (opts.meeting_ids?.length && !opts.meeting_ids.includes(d.meeting.id)) return false;
    if (opts.days && Date.parse(d.meeting.started_at ?? d.meeting.created_at) < now - opts.days * DAY) return false;
    return true;
  });
  const scored = pool
    .flatMap(passages)
    .map((p) => {
      const t = p.text.toLowerCase();
      const hits = words.filter((w) => t.includes(w)).length;
      return { p, score: hits + (hits && p.offset_s !== null ? 0.2 : 0) };
    })
    .filter((x) => x.score >= Math.min(2, Math.max(1, Math.ceil(words.length / 2))))
    .sort((a, b) => b.score - a.score);
  const picked: Passage[] = [];
  for (const { p } of scored) {
    if (picked.length >= 3) break;
    if (picked.some((x) => x.text === p.text)) continue;
    picked.push(p);
  }
  if (!words.length || !picked.length) return { answer: "I found nothing about that in your meetings.", citations: [], searched_meetings: pool.length };
  const citations: MemoryCitation[] = picked.map((p, i) => ({ index: i + 1, meeting_id: p.meeting_id, title: p.title, date: p.date, offset_s: p.offset_s, quote: p.text }));
  const sentences = picked.map((p, i) => {
    const where = `In “${p.title}”`;
    const what = p.text.replace(/[.!?]+$/, "");
    if (p.who === "Summary" || p.who === "Notes") return `${where}, the notes say: ${what} [${i + 1}].`;
    if (p.who === "Action item") return `${where}, there is an action item: ${what} [${i + 1}].`;
    return `${where}, ${p.who} said: “${what}” [${i + 1}].`;
  });
  return { answer: sentences.join(" "), citations, searched_meetings: pool.length };
}

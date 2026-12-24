import { describe, expect, it } from "vitest";
import { meetingPageHtml, meetingPageMarkdown, recapText } from "../lib/exporters";
import { markdownToHtml, parseInline, parseMarkdown } from "../lib/markdown";
import { initialLiveState, liveMeetingReducer, normalizeDetail, upsertArtifact, type LiveMeetingState } from "../lib/meetingReducer";
import type { Artifact, LiveEvent, Meeting, MeetingDetail, WorkItem } from "../lib/types";
import { addNote, BOARD_H, BOARD_W, groupAt, moveNote, normalizeBoard, NOTE_H, NOTE_W, notesByGroup, removeNote } from "../lib/whiteboard";
import { addItem, editItem, itemLine, normalizeItems, removeItem, toggleItem } from "../lib/workItems";

const meeting: Meeting = {
  id: "m1", title: "Offsite planning", url: "", platform: "google_meet", mode: "bot", bot_name: "Lumi", status: "in_meeting", status_detail: "",
  language: "", translate_to: "", voice_replies: false, chat_replies: true, post_translations: false, participants: ["Priya"],
  created_at: "2026-01-01T10:00:00Z", started_at: "2026-01-01T10:00:00Z", ended_at: null, summary: null,
};
const item = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, text: `Task ${id}`, owner: "Priya", due: "Friday", done: false, source: "lumi", edited: false, ...extra });
const art = (id: string, extra: Partial<Artifact> = {}): Artifact => ({
  id, meeting_id: "m1", kind: "doc", title: `Doc ${id}`, status: "ready", request: "", requested_by: "", created_at: "2026-01-01T10:05:00Z",
  updated_at: "2026-01-01T10:05:00Z", version: 1, error: "", content: { markdown: "# Plan\n- one" }, ...extra,
});

describe("markdown", () => {
  it("parses headings, lists, task boxes, quotes, rules and code", () => {
    const blocks = parseMarkdown("# Plan\n\nIntro **bold** text.\n\n- one\n- [x] done\n- [ ] todo\n\n1. first\n2. second\n\n> quoted\n\n---\n\n```\ncode <b>\n```");
    expect(blocks.map((b) => b.type)).toEqual(["h", "p", "ul", "ol", "quote", "hr", "code"]);
    const ul = blocks[2] as Extract<(typeof blocks)[number], { type: "ul" }>;
    expect(ul.items.map((i) => i.checked)).toEqual([null, true, false]);
  });

  it("keeps only safe links and leaves snake_case words alone", () => {
    expect(parseInline("[ok](https://example.com) [bad](javascript:alert(1)) [app](/meetings/1)")).toEqual([
      { t: "link", href: "https://example.com", c: [{ t: "text", v: "ok" }] },
      { t: "text", v: " bad) " },
      { t: "link", href: "/meetings/1", c: [{ t: "text", v: "app" }] },
    ]);
    expect(parseInline("ef_construction and m_16")).toEqual([{ t: "text", v: "ef_construction and m_16" }]);
  });

  it("escapes HTML and nests headings for exports", () => {
    const html = markdownToHtml("# Title <script>\n\nHi <img src=x onerror=alert(1)>", 2);
    expect(html).toContain("<h3>Title &lt;script&gt;</h3>");
    expect(html).not.toContain("<img");
  });
});

describe("action items", () => {
  it("adds your own item, marks changed Lumi items as edited and toggles or removes", () => {
    let items = [item("a1"), item("a2", { source: "you" })];
    items = addItem(items, { text: "  Book the venue ", owner: "Sam" });
    expect(items[2]).toMatchObject({ text: "Book the venue", owner: "Sam", source: "you", done: false, edited: false });
    items = editItem(items, "a1", { text: "Task a1 (changed)" });
    expect(items[0].edited).toBe(true);
    expect(editItem(items, "a2", { owner: "Lena" })[1].edited).toBe(false);
    expect(editItem([item("a3")], "a3", { text: "Task a3" })[0].edited).toBe(false); // no real change
    items = toggleItem(items, "a1");
    expect(items[0].done).toBe(true);
    expect(removeItem(items, "a2").map((i) => i.id)).toEqual(["a1", items[2].id]);
    expect(itemLine(item("x"))).toBe("Task x (Priya, Friday)");
  });

  it("fills in missing fields from a partial payload", () => {
    expect(normalizeItems([{ id: "z", text: "Hi" }])).toEqual([{ id: "z", text: "Hi", owner: "", due: "", done: false, source: "lumi", edited: false }]);
    expect(normalizeItems(undefined)).toEqual([]);
  });
});

describe("whiteboard helpers", () => {
  it("places notes without coordinates in their group's column and clamps the rest", () => {
    const b = normalizeBoard({ groups: ["A", "B"], notes: [{ id: "1", text: "x", group: "B" } as never, { id: "2", text: "y", x: 5000, y: -20, color: "", group: "A" }] });
    expect(b.notes[0].x).toBeGreaterThanOrEqual(BOARD_W / 2);
    expect(groupAt(b.groups, b.notes[0].x)).toBe("B");
    expect(b.notes[1]).toMatchObject({ x: BOARD_W - NOTE_W, y: 0, color: "yellow" });
  });

  it("moving a note into another column changes its group; it never leaves the board", () => {
    let b = normalizeBoard({ groups: ["Options", "Decisions"], notes: [{ id: "n", text: "Lisbon", x: 40, y: 60, color: "yellow", group: "Options" }] });
    b = moveNote(b, "n", 800, 9999);
    expect(b.notes[0]).toMatchObject({ x: 800, y: BOARD_H - NOTE_H, group: "Decisions" });
  });

  it("adds notes in free spots and lists them by group", () => {
    let b = normalizeBoard({ groups: ["Ideas", "Risks"], notes: [] });
    const first = addNote(b, { group: "Risks", text: "Rain" });
    b = first.board;
    const second = addNote(b, { group: "Risks", text: "Cost" });
    expect(second.note.y).toBeGreaterThan(first.note.y);
    b = second.board;
    expect(notesByGroup(b)).toEqual([{ group: "Ideas", notes: [] }, { group: "Risks", notes: [first.note, second.note] }]);
    expect(removeNote(b, first.note.id).notes).toHaveLength(1);
  });
});

function loaded(extra: Partial<MeetingDetail> = {}): LiveMeetingState {
  const detail = { meeting: { ...meeting, action_items: [item("a1")], notes_locked: true }, segments: [], interactions: [], notes: "- hi", live: true, diagnostics: null, ...extra } as MeetingDetail;
  return liveMeetingReducer(initialLiveState, { type: "load", detail });
}
const ev = (s: LiveMeetingState, event: LiveEvent) => liveMeetingReducer(s, { type: "event", event });

describe("meeting reducer (v3)", () => {
  it("lifts action items and the notes lock from the meeting dict", () => {
    const d = normalizeDetail({ meeting: { ...meeting, action_items: [item("a1")], notes_locked: true }, segments: [], interactions: [], notes: "", live: true, diagnostics: null });
    expect(d.action_items?.map((i) => i.id)).toEqual(["a1"]);
    expect(d.notes_locked).toBe(true);
    expect(loaded().detail?.notes_locked).toBe(true);
  });

  it("applies action_items, notes (with locked) and status events", () => {
    let s = ev(loaded(), { type: "action_items", meeting_id: "m1", data: { items: [item("a1", { done: true }), item("a2")] } });
    expect(s.detail!.action_items!.map((i) => [i.id, i.done])).toEqual([["a1", true], ["a2", false]]);
    s = ev(s, { type: "notes", meeting_id: "m1", data: { notes: "- new", locked: false } });
    expect(s.detail).toMatchObject({ notes: "- new", notes_locked: false });
    s = ev(s, { type: "notes", meeting_id: "m1", data: { notes: "- newer" } });
    expect(s.detail!.notes_locked).toBe(false);
    s = ev(s, { type: "status", meeting_id: "m1", data: { ...meeting, notes_locked: true, action_items: [item("a9")] } });
    expect(s.detail!.notes_locked).toBe(true);
    expect(s.detail!.action_items!.map((i) => i.id)).toEqual(["a9"]);
  });

  it("upserts artifacts from events newest first and ignores stale versions", () => {
    let s = liveMeetingReducer(loaded(), { type: "artifacts", artifacts: [art("a"), art("b", { created_at: "2026-01-01T10:09:00Z" })] });
    expect(s.artifacts!.map((a) => a.id)).toEqual(["b", "a"]);
    s = ev(s, { type: "artifact", meeting_id: "m1", data: { artifact: art("a", { version: 3, title: "New title" }) } });
    expect(s.artifacts!.find((a) => a.id === "a")).toMatchObject({ version: 3, title: "New title" });
    s = ev(s, { type: "artifact", meeting_id: "m1", data: { artifact: art("a", { version: 2, title: "Old" }) } });
    expect(s.artifacts!.find((a) => a.id === "a")!.title).toBe("New title");
    s = liveMeetingReducer(s, { type: "artifact_removed", id: "b" });
    expect(s.artifacts!.map((a) => a.id)).toEqual(["a"]);
    expect(upsertArtifact(null, art("c")).map((a) => a.id)).toEqual(["c"]);
  });

  it("ignores artifact events for other meetings", () => {
    const s = loaded();
    expect(ev(s, { type: "artifact", meeting_id: "other", data: { artifact: art("x", { meeting_id: "other" }) } })).toBe(s);
  });
});

describe("whole-page export and recap", () => {
  const detail: MeetingDetail = {
    meeting: { ...meeting, summary: null },
    segments: [{ id: 1, meeting_id: "m1", created_at: "", offset_s: 65, duration_s: 2, speaker: "Priya", source: "audio", text: "Let's go to Lisbon", language: "en", translation: "" }],
    interactions: [],
    notes: "# Decisions\n- Lisbon in May",
    live: true,
    diagnostics: null,
    action_items: [item("a1", { done: true, text: "Book flights" }), item("a2", { text: "Compare <venues>", owner: "", due: "" })],
  };
  const artifacts = [
    art("d1", { title: "Offsite plan", content: { markdown: "# Offsite plan\n## Budget\n- 5k" } }),
    art("w1", { kind: "whiteboard", title: "Options", content: { groups: ["Places", "Risks"], notes: [{ id: "n1", text: "Lisbon", x: 40, y: 80, color: "yellow", group: "Places" }, { id: "n2", text: "Rain", x: 700, y: 80, color: "red", group: "Risks" }] } }),
  ];

  it("Markdown has notes, action items, docs, whiteboard groups and the transcript", () => {
    const md = meetingPageMarkdown({ detail, artifacts });
    expect(md).toContain("## Notes\n\n### Decisions\n- Lisbon in May");
    expect(md).toContain("- [x] Book flights (Priya, Friday)");
    expect(md).toContain("- [ ] Compare <venues>");
    expect(md).toContain("## Doc: Offsite plan\n\n### Offsite plan\n#### Budget");
    expect(md).toContain("## Whiteboard: Options\n\n### Places\n\n- Lisbon\n\n### Risks\n\n- Rain");
    expect(md).toContain("**Priya** `01:05` Let's go to Lisbon");
  });

  it("HTML is a standalone, escaped page", () => {
    const html = meetingPageHtml({ detail, artifacts });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Offsite planning</title>");
    expect(html).toContain("Compare &lt;venues&gt;");
    expect(html).toContain('<input type="checkbox" disabled checked> Book flights');
    expect(html).toContain("<h3>Places</h3>\n<ul><li>Lisbon</li></ul>");
    expect(html).not.toContain("<venues>");
  });

  it("the fallback recap has the notes so far and the action items", () => {
    const r = recapText(detail);
    expect(r).toContain("Recap: Offsite planning");
    expect(r).toContain("Notes so far:");
    expect(r).toContain("- [x] Book flights (Priya, Friday)");
  });
});

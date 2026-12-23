import { describe, expect, it } from "vitest";
import { ACTIVITY_CAP, initialLiveState, liveMeetingReducer, participantsOf, pendingSuggestions, type LiveMeetingState } from "../lib/meetingReducer";
import type { Activity, Interaction, LiveEvent, Meeting, MeetingDetail, Segment } from "../lib/types";

const meeting: Meeting = {
  id: "m1", title: "Sync", url: "", platform: "google_meet", mode: "bot", bot_name: "Nova", status: "in_meeting", status_detail: "",
  language: "", translate_to: "", voice_replies: true, chat_replies: true, post_translations: false, participants: ["Priya", "Sam"],
  created_at: "2026-01-01T10:00:00Z", started_at: "2026-01-01T10:00:00Z", ended_at: null, summary: null,
};
const seg = (id: number, offset: number, text = "hello", speaker = "Priya"): Segment => ({
  id, meeting_id: "m1", created_at: "", offset_s: offset, duration_s: 2, speaker, source: "audio", text, language: "en", translation: "",
});
const inter = (id: number, extra: Partial<Interaction> = {}): Interaction => ({
  id, meeting_id: "m1", created_at: "", channel: "voice", asked_by: "Sam", question: "Q?", answer: "A [1].", status: "answered",
  sources: [], used_search: false, latency_ms: 100, ...extra,
});
const act = (id: number): Activity => ({ id, meeting_id: "m1", created_at: "", agent: "research", action: "Web search", detail: "", duration_ms: 10, status: "ok" });

function loaded(): LiveMeetingState {
  const detail: MeetingDetail = { meeting, segments: [seg(1, 0), seg(2, 5)], interactions: [inter(1)], notes: "", live: true, diagnostics: null };
  return liveMeetingReducer(initialLiveState, { type: "load", detail, activity: [act(1)] });
}
const ev = (s: LiveMeetingState, event: LiveEvent) => liveMeetingReducer(s, { type: "event", event, now: 1000 });

describe("liveMeetingReducer", () => {
  it("appends new segments and replaces segment_update in place", () => {
    let s = ev(loaded(), { type: "segment", meeting_id: "m1", data: seg(3, 9, "Hey Nova") });
    expect(s.detail!.segments.map((x) => x.id)).toEqual([1, 2, 3]);
    s = ev(s, { type: "segment_update", meeting_id: "m1", data: seg(3, 9, "Hey Nova, what is HNSW?") });
    expect(s.detail!.segments).toHaveLength(3);
    expect(s.detail!.segments[2].text).toBe("Hey Nova, what is HNSW?");
  });

  it("keeps segments in time order when one arrives late", () => {
    const s = ev(loaded(), { type: "segment", meeting_id: "m1", data: seg(9, 3) });
    expect(s.detail!.segments.map((x) => x.offset_s)).toEqual([0, 3, 5]);
  });

  it("adds suggestions as pending and resolves them through interaction updates", () => {
    let s = ev(loaded(), { type: "thinking", meeting_id: "m1", data: { question: "Q2?", asker: "Sam", channel: "voice" } });
    expect(s.thinking?.question).toBe("Q2?");
    s = ev(s, { type: "progress", meeting_id: "m1", data: { question: "Q2?", stage: "Searching the web" } });
    expect(s.thinking?.stage).toBe("Searching the web");
    s = ev(s, { type: "suggestion", meeting_id: "m1", data: inter(2, { status: undefined }) });
    expect(s.thinking).toBeNull();
    expect(pendingSuggestions(s.detail!.interactions).map((i) => i.id)).toEqual([2]);
    s = ev(s, { type: "interaction", meeting_id: "m1", data: inter(2, { status: "approved" }) });
    expect(pendingSuggestions(s.detail!.interactions)).toHaveLength(0);
    expect(s.detail!.interactions).toHaveLength(2);
  });

  it("prepends activity, de-duplicates by id and caps the list", () => {
    let s = ev(loaded(), { type: "activity", meeting_id: "m1", data: act(2) });
    expect(s.activity.map((a) => a.id)).toEqual([2, 1]);
    s = ev(s, { type: "activity", meeting_id: "m1", data: { ...act(1), status: "error" } });
    expect(s.activity.map((a) => a.id)).toEqual([1, 2]);
    expect(s.activity[0].status).toBe("error");
    for (let i = 10; i < 10 + ACTIVITY_CAP + 5; i++) s = ev(s, { type: "activity", meeting_id: "m1", data: act(i) });
    expect(s.activity).toHaveLength(ACTIVITY_CAP);
  });

  it("updates status, notes, summary and speaking", () => {
    let s = ev(loaded(), { type: "status", meeting_id: "m1", data: { ...meeting, status: "ended" } });
    expect(s.detail!.live).toBe(false);
    s = ev(s, { type: "notes", meeting_id: "m1", data: { notes: "- a" } });
    expect(s.detail!.notes).toBe("- a");
    s = ev(s, { type: "summary", meeting_id: "m1", data: { title: "T", overview: "", key_points: [], decisions: [], action_items: [], open_questions: [] } });
    expect(s.detail!.meeting.summary?.title).toBe("T");
    s = ev(s, { type: "speaking", meeting_id: "m1", data: { text: "Hi", duration_s: 2 } });
    expect(s.speaking).toMatchObject({ text: "Hi", started_at: 1000 });
    expect(liveMeetingReducer(s, { type: "speaking_done" }).speaking).toBeNull();
  });

  it("ignores events for other meetings", () => {
    const before = loaded();
    expect(ev(before, { type: "segment", meeting_id: "other", data: seg(5, 1) })).toBe(before);
  });

  it("lists participants by activity, including silent listed ones", () => {
    const s = ev(loaded(), { type: "segment", meeting_id: "m1", data: seg(4, 20, "x", "Lena") });
    expect(participantsOf(s.detail!)).toEqual([
      { name: "Priya", lines: 2, listed: true },
      { name: "Lena", lines: 1, listed: false },
      { name: "Sam", lines: 0, listed: true },
    ]);
  });
});

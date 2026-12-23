import { describe, expect, it } from "vitest";
import { applyEvent, emptyFeed, livePending, setInteractionStatus, MAX_SEGMENTS } from "../../src/shared/feed";

const m = "m1";

describe("feed reducer", () => {
  it("adds and updates segments in arrival order", () => {
    let f = emptyFeed(m);
    f = applyEvent(f, { type: "segment", meeting_id: m, data: { id: 1, text: "Hel" } });
    f = applyEvent(f, { type: "segment", meeting_id: m, data: { id: 2, text: "Second" } });
    f = applyEvent(f, { type: "segment_update", meeting_id: m, data: { id: 1, text: "Hello", translation: "Bonjour" } });
    expect(f.order).toEqual(["s:1", "s:2"]);
    expect(f.segments[0]).toMatchObject({ text: "Hello", translation: "Bonjour" });
  });

  it("tracks research progress until the answer arrives", () => {
    let f = emptyFeed(m);
    f = applyEvent(f, { type: "thinking", meeting_id: m, data: { question: "What is X?" } }, 1000);
    f = applyEvent(f, { type: "progress", meeting_id: m, data: { question: "what is x?", stage: "searching" } }, 2000);
    expect(f.pending).toEqual([{ question: "What is X?", stage: "searching", at: 2000 }]);
    f = applyEvent(f, { type: "suggestion", meeting_id: m, data: { id: 7, question: "What is X?", answer: "X [1]", status: "suggested", sources: [] } });
    expect(f.pending).toEqual([]);
    expect(f.order).toEqual(["i:7"]);
    f = setInteractionStatus(f, 7, "approved");
    expect(f.interactions[0].status).toBe("approved");
    f = applyEvent(f, { type: "interaction", meeting_id: m, data: { id: 7, question: "What is X?", answer: "X [1]", status: "approved" } });
    expect(f.interactions).toHaveLength(1);
  });

  it("caps segments and keeps activity newest first", () => {
    let f = emptyFeed(m);
    for (let i = 0; i < MAX_SEGMENTS + 5; i++) f = applyEvent(f, { type: "segment", meeting_id: m, data: { id: i, text: String(i) } });
    expect(f.segments).toHaveLength(MAX_SEGMENTS);
    expect(f.order[0]).toBe("s:5");
    f = applyEvent(f, { type: "activity", meeting_id: m, data: { id: "a", agent: "research", action: "search" } });
    f = applyEvent(f, { type: "activity", meeting_id: m, data: { id: "b", agent: "answer", action: "draft" } });
    expect(f.activity.map((a) => a.id)).toEqual(["b", "a"]);
  });

  it("stores the summary and drops stale pending items", () => {
    let f = applyEvent(emptyFeed(m), { type: "thinking", meeting_id: m, data: { question: "Q" } }, 0);
    expect(livePending(f, 60_000)).toHaveLength(1);
    expect(livePending(f, 200_000)).toHaveLength(0);
    f = applyEvent(f, { type: "summary", meeting_id: m, data: { overview: "Done", key_points: ["a"] } });
    expect(f.summary?.overview).toBe("Done");
    expect(f.pending).toEqual([]);
  });
});

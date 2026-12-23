import { describe, expect, it } from "vitest";
import { PRESET_LIST, STAGES, buildScript, currentSpeaker, parseCitations, stateAt, visibleAnswer, formatOffset } from "./script";

describe("demo script", () => {
  it("is sorted by time and ends with an end event", () => {
    for (const p of PRESET_LIST) {
      const s = buildScript(p.id);
      const times = s.events.map((e) => e.at);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
      expect(s.events.at(-1)?.type).toBe("end");
      expect(s.duration).toBe(s.events.at(-1)?.at);
    }
  });

  it("starts empty and idle", () => {
    const st = stateAt(buildScript("python"), -1);
    expect(st.segments).toHaveLength(0);
    expect(Object.values(st.stages).every((x) => x.status === "idle")).toBe(true);
    expect(st.finished).toBe(false);
  });

  it("runs the full pipeline for a search question", () => {
    const s = buildScript("python");
    const end = stateAt(s, s.duration);
    expect(end.finished).toBe(true);
    expect(end.summary?.actionItems.length).toBeGreaterThan(0);
    for (const st of STAGES) expect(end.stages[st.id].status).toBe("done");
    expect(end.results.length).toBeGreaterThan(0);
    expect(end.posted).toBe(true);
    const addressed = end.segments.find((x) => x.addressed);
    expect(addressed?.text).toMatch(/Hey Nova/);
    // the assistant's spoken line comes after the question
    const ids = end.segments.map((x) => x.id);
    expect(ids.indexOf("a")).toBeGreaterThan(ids.indexOf("q"));
  });

  it("skips research when no search is needed", () => {
    const s = buildScript("recap");
    const end = stateAt(s, s.duration);
    expect(end.stages.research.status).toBe("skipped");
    expect(end.query).toBeNull();
    expect(end.answer?.sources).toHaveLength(0);
  });

  it("orders stages: intent before research before answer before voice", () => {
    const s = buildScript("pgvector");
    const firstActive = (id: string) =>
      s.events.find((e) => e.type === "stage" && e.stage === id && e.status === "active")!.at;
    expect(firstActive("intent")).toBeLessThan(firstActive("research"));
    expect(firstActive("research")).toBeLessThan(firstActive("answer"));
    expect(firstActive("answer")).toBeLessThan(firstActive("voice"));
  });

  it("every citation in an answer points to a provided source", () => {
    for (const p of PRESET_LIST) {
      const s = buildScript(p.id);
      const end = stateAt(s, s.duration);
      const indexes = new Set(end.answer!.sources.map((x) => x.index));
      for (const part of parseCitations(end.answer!.text)) if (part.kind === "cite") expect(indexes.has(part.n)).toBe(true);
    }
  });

  it("streams the answer without cutting a citation marker", () => {
    const s = buildScript("python");
    const start = s.events.find((e) => e.type === "answer")!;
    let prev = 0;
    for (let t = start.at; t <= s.duration; t += 37) {
      const st = stateAt(s, t);
      const { text } = visibleAnswer(st, t);
      expect(text.length).toBeGreaterThanOrEqual(prev);
      prev = text.length;
      const lastOpen = text.lastIndexOf("[");
      expect(lastOpen === -1 || text.indexOf("]", lastOpen) !== -1).toBe(true);
    }
    expect(visibleAnswer(stateAt(s, s.duration), s.duration).done).toBe(true);
  });

  it("falls back to the first preset for an unknown id", () => {
    expect(buildScript("nope").preset.id).toBe(PRESET_LIST[0]!.id);
  });
});

describe("parseCitations", () => {
  it("splits text and markers", () => {
    expect(parseCitations("A [1][2] b [10].")).toEqual([
      { kind: "text", text: "A " },
      { kind: "cite", n: 1 },
      { kind: "cite", n: 2 },
      { kind: "text", text: " b " },
      { kind: "cite", n: 10 },
      { kind: "text", text: "." },
    ]);
  });
  it("leaves other brackets alone", () => {
    expect(parseCitations("array[i] [x]")).toEqual([{ kind: "text", text: "array[i] [x]" }]);
  });
});

it("formats offsets as mm:ss", () => {
  expect(formatOffset(0)).toBe("00:00");
  expect(formatOffset(75)).toBe("01:15");
});

describe("currentSpeaker", () => {
  it("follows the latest line and Nova's voice", () => {
    const s = buildScript("python");
    const q = s.events.find((e) => e.type === "segment" && e.segment.addressed)!;
    expect(currentSpeaker(s, q.at + 100)).toBe("Lena");
    const voice = s.events.find((e) => e.type === "stage" && e.stage === "voice" && e.status === "active")!;
    expect(currentSpeaker(s, voice.at + 50)).toBe("Nova");
    expect(currentSpeaker(s, s.duration)).toBeNull();
  });
});

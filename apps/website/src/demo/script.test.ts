import { describe, expect, it } from "vitest";
import {
  APPROVAL_CHOICES,
  DOC_LINES,
  DOC_TITLE,
  JOIN_AT,
  PRESET_LIST,
  STAGES,
  buildScript,
  currentSpeaker,
  formatOffset,
  lumiMood,
  parseCitations,
  stateAt,
  visibleAnswer,
} from "./script";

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

  it("starts empty, idle and outside the meeting", () => {
    const st = stateAt(buildScript("timezone"), -1);
    expect(st.presence).toBe("away");
    expect(st.segments).toHaveLength(0);
    expect(Object.values(st.stages).every((x) => x.status === "idle")).toBe(true);
    expect(st.finished).toBe(false);
  });

  it("asks before it joins, and hears nothing until it has joined", () => {
    for (const p of PRESET_LIST) {
      const s = buildScript(p.id);
      const prompt = s.events.find((e) => e.type === "prompt")!;
      const joined = s.events.find((e) => e.type === "joined")!;
      const firstSegment = s.events.find((e) => e.type === "segment")!;
      expect(prompt.at).toBeLessThan(joined.at);
      expect(joined.at).toBe(s.joinAt);
      expect(firstSegment.at).toBeGreaterThan(joined.at);
      // while asking: the question is up and the transcript is empty
      const asking = stateAt(s, joined.at - 1);
      expect(asking.presence).toBe("asking");
      expect(asking.stages.ask.status).toBe("active");
      expect(asking.segments).toHaveLength(0);
      expect(stateAt(s, joined.at).presence).toBe("joined");
    }
  });

  it("introduces itself as an AI as soon as it joins", () => {
    const s = buildScript("timezone");
    const first = s.events.find((e) => e.type === "segment");
    expect(first?.type === "segment" && first.segment.speaker).toBe("Lumi");
    expect(first?.type === "segment" && first.segment.intro).toBe(true);
    expect(first?.type === "segment" && first.segment.text).toMatch(/AI assistant/);
  });

  it("runs every step for a question that needs the web", () => {
    const s = buildScript("timezone");
    const end = stateAt(s, s.duration);
    expect(end.finished).toBe(true);
    expect(end.summary?.actionItems.length).toBeGreaterThan(0);
    for (const st of STAGES) expect(end.stages[st.id].status).toBe("done");
    expect(end.results.length).toBeGreaterThan(0);
    expect(end.posted).toBe(true);
    const addressed = end.segments.find((x) => x.addressed);
    expect(addressed?.text).toMatch(/^Hey Lumi/);
    // Lumi's spoken reply comes after the question
    const ids = end.segments.map((x) => x.id);
    expect(ids.indexOf("a")).toBeGreaterThan(ids.indexOf("q"));
  });

  it("skips the web when no search is needed", () => {
    for (const id of ["recap", "translate"]) {
      const s = buildScript(id);
      const end = stateAt(s, s.duration);
      expect(end.stages.research.status).toBe("skipped");
      expect(end.query).toBeNull();
      expect(end.answer?.sources).toHaveLength(0);
    }
  });

  it("orders the steps: ask, listen, doc, wake, look up, answer, notes", () => {
    const s = buildScript("train");
    const firstActive = (id: string) =>
      s.events.find((e) => e.type === "stage" && e.stage === id && e.status === "active")!.at;
    const order = STAGES.map((st) => firstActive(st.id));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("every citation in an answer points to a provided source", () => {
    for (const p of PRESET_LIST) {
      const s = buildScript(p.id);
      const end = stateAt(s, s.duration);
      const indexes = new Set(end.answer!.sources.map((x) => x.index));
      for (const part of parseCitations(end.answer!.text)) if (part.kind === "cite") expect(indexes.has(part.n)).toBe(true);
    }
  });

  it("every line has a Spanish and a Hindi translation", () => {
    for (const p of PRESET_LIST) {
      const s = buildScript(p.id);
      for (const seg of stateAt(s, s.duration).segments) {
        expect(seg.translations.es.length).toBeGreaterThan(0);
        expect(seg.translations.hi.length).toBeGreaterThan(0);
      }
    }
  });

  it("streams the answer without cutting a citation marker", () => {
    const s = buildScript("timezone");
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

describe("currentSpeaker and lumiMood", () => {
  it("follows the latest line, including Lumi's own", () => {
    const s = buildScript("timezone");
    const q = s.events.find((e) => e.type === "segment" && e.segment.addressed)!;
    expect(currentSpeaker(s, q.at + 100)).toBe("Lena");
    const reply = s.events.find((e) => e.type === "segment" && e.segment.id === "a")!;
    expect(currentSpeaker(s, reply.at + 50)).toBe("Lumi");
    expect(currentSpeaker(s, s.duration)).toBeNull();
  });

  it("moves Lumi through asking, listening, thinking and speaking", () => {
    const s = buildScript("timezone");
    expect(lumiMood(s, 0)).toBe("idle");
    expect(lumiMood(s, JOIN_AT - 10)).toBe("asking");
    const q = s.events.find((e) => e.type === "segment" && e.segment.addressed)!;
    expect(lumiMood(s, q.at - 10)).toBe("listening");
    expect(lumiMood(s, q.at + 600)).toBe("thinking");
    const reply = s.events.find((e) => e.type === "segment" && e.segment.id === "a")!;
    expect(lumiMood(s, reply.at + 50)).toBe("speaking");
    expect(lumiMood(s, s.duration)).toBe("idle");
  });
});

describe("v3: doc, web search approval and recap", () => {
  it("drafts a doc from the call once someone asks, and says where it is", () => {
    for (const p of PRESET_LIST) {
      const s = buildScript(p.id);
      const ask = s.events.find((e) => e.type === "segment" && e.segment.asksForDoc)!;
      const start = s.events.find((e) => e.type === "doc_start")!;
      expect(start.at).toBeGreaterThan(ask.at);
      const started = stateAt(s, start.at);
      expect(started.doc).toEqual({ title: DOC_TITLE, lines: [], status: "drafting" });
      expect(started.focus).toBe("doc");
      expect(started.segments.at(-1)?.text).toBe(`I started "${DOC_TITLE}". It's on this meeting's page in Lumi.`);
      const end = stateAt(s, s.duration);
      expect(end.doc?.status).toBe("ready");
      expect(end.doc?.lines.slice(0, DOC_LINES.length)).toEqual(DOC_LINES);
      expect(end.stages.doc.status).toBe("done");
    }
    expect(stateAt(buildScript("timezone"), Infinity).doc?.lines.at(-1)).toMatch(/Tokyo kickoff/);
  });

  it("asks before it searches the web, and only searches after the OK", () => {
    for (const id of ["timezone", "train"]) {
      const s = buildScript(id);
      const ask = s.events.find((e) => e.type === "approval")!;
      const ok = s.events.find((e) => e.type === "approval_answer")!;
      const query = s.events.find((e) => e.type === "query")!;
      expect(ask.at).toBeLessThan(ok.at);
      expect(ok.at).toBeLessThan(query.at);
      const waiting = stateAt(s, ok.at - 1);
      expect(waiting.approval).toMatchObject({ asker: "Lena", decision: null });
      expect(waiting.approval?.question).toMatch(/^[A-Z]/);
      expect(waiting.approval?.question).not.toMatch(/^Hey Lumi/);
      expect(waiting.query).toBeNull();
      expect(waiting.stages.research.detail).toBe("asking you first");
      expect(lumiMood(s, ok.at - 1)).toBe("asking");
      expect(stateAt(s, ok.at).approval?.decision).toBe("meeting");
    }
    expect(APPROVAL_CHOICES.map((c) => c.label)).toEqual(["Allow once", "This meeting", "Always", "Don't"]);
  });

  it("never asks when no search is needed", () => {
    for (const id of ["recap", "translate"]) {
      const s = buildScript(id);
      expect(s.events.some((e) => e.type === "approval")).toBe(false);
      expect(stateAt(s, s.duration).approval).toBeNull();
    }
  });

  it("shares a recap in the chat before the call ends", () => {
    for (const p of PRESET_LIST) {
      const s = buildScript(p.id);
      const recap = s.events.find((e) => e.type === "recap")!;
      const ended = s.events.find((e) => e.type === "stage" && e.stage === "listen" && e.status === "done")!;
      expect(recap.at).toBeLessThan(ended.at);
      const end = stateAt(s, s.duration);
      expect(end.recapShared).toBe(true);
      expect(end.segments.find((x) => x.id === "r")?.speaker).toBe("Lumi");
    }
  });
});

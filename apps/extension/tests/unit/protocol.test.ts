import { describe, expect, it } from "vitest";
import { build, encodeClientMessage, parseServerEvent, splitCitations } from "../../src/shared/protocol";

describe("client message builders", () => {
  it("build the contract's text frames", () => {
    expect(JSON.parse(encodeClientMessage(build.chat("Priya", "  What is the budget?  ")))).toEqual({ type: "chat", sender: "Priya", text: "What is the budget?" });
    expect(build.chat("", "hi")).toEqual({ type: "chat", sender: "Participant", text: "hi" });
    expect(build.participants(["Priya", "Sam", "Priya", " "])).toEqual({ type: "participants", names: ["Priya", "Sam"] });
    expect(build.ask("Why?")).toEqual({ type: "ask", question: "Why?" });
    expect(build.chatSent("Answer [1]")).toEqual({ type: "chat_sent", text: "Answer [1]" });
    expect(build.approve(12, { chat: true, voice: false })).toEqual({ type: "approve", interaction_id: 12, chat: true, voice: false });
    expect(build.dismiss(12)).toEqual({ type: "dismiss", interaction_id: 12 });
    expect(build.stop()).toEqual({ type: "stop" });
    expect(build.ping()).toEqual({ type: "ping" });
  });

  it("caps very long text", () => {
    expect((build.chat("a", "x".repeat(10_000)) as { text: string }).text.length).toBe(4000);
  });
});

describe("parseServerEvent", () => {
  it("parses events and commands", () => {
    expect(parseServerEvent(JSON.stringify({ type: "segment", meeting_id: "m1", data: { id: 1, text: "hello", speaker: "Priya" } }))).toMatchObject({
      type: "segment",
      data: { id: 1, text: "hello" },
    });
    expect(parseServerEvent(JSON.stringify({ type: "send_chat", meeting_id: "m1", data: { text: "Hi", interaction_id: 3 } }))).toEqual({
      type: "send_chat",
      meeting_id: "m1",
      data: { text: "Hi", interaction_id: 3 },
    });
    expect(parseServerEvent(JSON.stringify({ type: "speak", meeting_id: "m1", data: { wav_b64: "UklGRg==", text: "x" } }))?.type).toBe("speak");
    const sug = parseServerEvent(JSON.stringify({ type: "suggestion", meeting_id: "m1", data: { id: 4, question: "Q", answer: "A [1]", status: "suggested" } }));
    expect(sug).toMatchObject({ type: "suggestion", data: { id: 4, sources: [] } });
    expect(parseServerEvent(JSON.stringify({ type: "error", meeting_id: "m", data: {} }))).toMatchObject({ data: { message: "Unknown error" } });
  });

  it("rejects malformed, unknown and incomplete frames", () => {
    expect(parseServerEvent("not json")).toBeNull();
    expect(parseServerEvent("[]")).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "mystery", data: {} }))).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "segment", data: { id: 1 } }))).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "send_chat", data: { text: "   " } }))).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "speak", data: {} }))).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "suggestion", data: { question: "no id" } }))).toBeNull();
  });
});

describe("splitCitations", () => {
  it("splits [n] markers, including lists", () => {
    expect(splitCitations("Paris is the capital [1]. Lyon is big [2, 3].")).toEqual([
      { kind: "text", text: "Paris is the capital " },
      { kind: "cite", index: 1 },
      { kind: "text", text: ". Lyon is big " },
      { kind: "cite", index: 2 },
      { kind: "cite", index: 3 },
      { kind: "text", text: "." },
    ]);
    expect(splitCitations("No sources")).toEqual([{ kind: "text", text: "No sources" }]);
  });
});

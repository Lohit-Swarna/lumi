import { describe, expect, it, vi } from "vitest";
import { APPROVAL_CHOICES, CHAT_COMMANDS, approvalText, isApprovalDecision, secondsLeft } from "../../src/shared/approvals";
import { answerToolApproval } from "../../src/shared/backend";
import { APPROVAL_TIMEOUT_MS, applyEvent, approvalDeadline, emptyFeed, liveApprovals, resolveApproval, type Feed } from "../../src/shared/feed";
import { parseServerEvent } from "../../src/shared/protocol";
import { meetingDashboardUrl, DEFAULT_SETTINGS } from "../../src/shared/settings";

const m = "m1";
const frame = (type: string, data: unknown, meeting_id = m) => JSON.stringify({ type, meeting_id, data });

describe("tool approval events", () => {
  it("parses tool_approval and fills the meeting from the envelope", () => {
    const ev = parseServerEvent(frame("tool_approval", { id: "ap1", tool: "web_search", question: "Venue capacity?", query: "venue capacity", asker: "Priya", channel: "voice", expires_at: "2026-12-24T10:01:30Z", extra: 1 }));
    expect(ev).toEqual({
      type: "tool_approval",
      meeting_id: m,
      data: { id: "ap1", meeting_id: m, tool: "web_search", question: "Venue capacity?", query: "venue capacity", asker: "Priya", channel: "voice", expires_at: "2026-12-24T10:01:30Z" },
    });
    expect(parseServerEvent(frame("tool_approval_resolved", { id: "ap1", decision: "meeting" }))).toEqual({
      type: "tool_approval_resolved",
      meeting_id: m,
      data: { id: "ap1", decision: "meeting" },
    });
  });

  it("rejects approvals without an id", () => {
    expect(parseServerEvent(frame("tool_approval", { question: "x" }))).toBeNull();
    expect(parseServerEvent(frame("tool_approval", { id: "" }))).toBeNull();
    expect(parseServerEvent(frame("tool_approval_resolved", {}))).toBeNull();
  });

  it("keeps waiting approvals in the feed until resolved or expired", () => {
    let f = emptyFeed(m);
    const ev = parseServerEvent(frame("tool_approval", { id: "ap1", question: "Q1" }))!;
    f = applyEvent(f, ev, 1_000);
    f = applyEvent(f, ev, 2_000); // duplicate
    f = applyEvent(f, parseServerEvent(frame("tool_approval", { id: "ap2", question: "Q2", expires_at: new Date(50_000).toISOString() }))!, 3_000);
    expect(f.approvals!.map((a) => a.id)).toEqual(["ap1", "ap2"]);
    expect(approvalDeadline(f.approvals![0])).toBe(1_000 + APPROVAL_TIMEOUT_MS);
    expect(approvalDeadline(f.approvals![1])).toBe(50_000);
    expect(liveApprovals(f, 60_000).map((a) => a.id)).toEqual(["ap1"]);
    expect(liveApprovals(f, 1_000 + APPROVAL_TIMEOUT_MS)).toEqual([]);
    f = applyEvent(f, parseServerEvent(frame("tool_approval_resolved", { id: "ap1", decision: "once" }))!);
    expect(f.approvals!.map((a) => a.id)).toEqual(["ap2"]);
    expect(resolveApproval(f, "nope")).toBe(f);
  });

  it("copes with a feed saved by an older version", () => {
    const old = { ...emptyFeed(m) } as Feed;
    delete old.approvals;
    expect(liveApprovals(old)).toEqual([]);
    expect(resolveApproval(old, "x")).toBe(old);
    const f = applyEvent(old, parseServerEvent(frame("tool_approval", { id: "a" }))!, 5);
    expect(f.approvals).toHaveLength(1);
  });
});

describe("approval card text and answers", () => {
  it("offers the four answers of the contract", () => {
    expect(APPROVAL_CHOICES.map((c) => [c.decision, c.label])).toEqual([
      ["once", "Allow once"],
      ["meeting", "This meeting"],
      ["always", "Always"],
      ["deny", "Don't"],
    ]);
    expect(isApprovalDecision("always")).toBe(true);
    expect(isApprovalDecision("forever")).toBe(false);
  });

  it("words the question", () => {
    expect(approvalText({ asker: "Priya", question: " \u201cWhat's the   capacity?\u201d ", query: "" })).toEqual({
      lead: "Priya asked:",
      quote: "What's the capacity?",
      ask: "Can I search the web for this?",
      label: "Web search",
    });
    expect(approvalText({ question: "", query: "" }).lead).toBe("Someone asked a question.");
    expect(approvalText({ question: "", query: "venue size" }).quote).toBe("venue size");
    expect(approvalText({ question: "x".repeat(500) }).quote.length).toBe(200);
    expect(secondsLeft(10_500, 1_000)).toBe(10);
    expect(secondsLeft(0, 1_000)).toBe(0);
  });

  it("posts the decision to the meeting's approval", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ approval: { id: "a/1" } }), { status: 200 }));
    await answerToolApproval({ backendUrl: "http://localhost:8000", apiToken: "t" }, "m 1", "a/1", "meeting", fetchImpl as unknown as typeof fetch);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("http://localhost:8000/api/meetings/m%201/tool-approvals/a%2F1");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ decision: "meeting" });
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer t");
  });
});

describe("meeting page and chat commands", () => {
  it("links to the meeting page", () => {
    expect(meetingDashboardUrl(DEFAULT_SETTINGS, "http://localhost:8000", "m1")).toBe("http://localhost:8000/meetings/m1");
    expect(meetingDashboardUrl({ ...DEFAULT_SETTINGS, dashboardUrl: "https://lumi.example" }, "", "a b")).toBe("https://lumi.example/meetings/a%20b");
  });
  it("lists the chat commands", () => {
    expect(CHAT_COMMANDS.map((c) => c.command)).toEqual(["/summary", "/actions", "/recap", "/translate", "/search", "/doc", "/board"]);
  });
});

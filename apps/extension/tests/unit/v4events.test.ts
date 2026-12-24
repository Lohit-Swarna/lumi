import { describe, expect, it, vi } from "vitest";
import { approvalChoices, approvalText, approvalTool } from "../../src/shared/approvals";
import { describeScreen, screenText } from "../../src/shared/backend";
import { applyEvent, emptyFeed, liveNotices } from "../../src/shared/feed";
import { noticeFor } from "../../src/shared/notices";
import { parseServerEvent, type ServerEvent } from "../../src/shared/protocol";
import { friendlyText, techWordsIn } from "../../src/shared/words";

const frame = (type: string, data: unknown) => JSON.stringify({ type, meeting_id: "m1", data });
const ev = (type: string, data: unknown) => parseServerEvent(frame(type, data)) as ServerEvent;

describe("v4 events", () => {
  it("parses the new call events and Lumi's request for a look at the screen", () => {
    expect(ev("capture_screen", { request_id: 7, asked_by: "Sam" })).toEqual({ type: "capture_screen", meeting_id: "m1", data: { request_id: "7", asked_by: "Sam" } });
    expect(ev("capture_screen", null)).toEqual({ type: "capture_screen", meeting_id: "m1", data: {} });
    expect(ev("stopped_listening", { by: "Sam" }).data).toEqual({ by: "Sam" });
    expect(ev("fallback_local", { meeting_id: "m1", reason: "failed:timeout" }).data).toEqual({ reason: "failed:timeout" });
    expect(ev("platform_changed", { platform: "google_meet", missing: ["chat", 3] }).data).toEqual({ platform: "google_meet", missing: ["chat"] });
    expect(ev("muted_by_host", {}).type).toBe("muted_by_host");
    expect(ev("rejoining", { attempt: 2 }).data).toEqual({ attempt: 2 });
    expect(ev("screen_description", { text: " A slide with Q3 revenue " }).data).toEqual({ text: "A slide with Q3 revenue" });
    expect(ev("screen_description", { segment: { id: 9, text: "A chart", source: "screen" } }).data).toEqual({ text: "A chart", segment_id: 9 });
    // the engine's shape: {text, segment_id, asked_by} after a `segment` event with source "screen"
    expect(ev("screen_description", { text: "A chart", segment_id: 12, asked_by: "Sam" }).data).toEqual({ text: "A chart", asked_by: "Sam", segment_id: 12 });
    expect(parseServerEvent(frame("screen_description", { text: "  " }))).toBeNull();
  });

  it("turns them into plain notices, never technical", () => {
    const n = (type: string, data: unknown) => noticeFor(ev(type, data), "Lumi", 5)!;
    expect(n("stopped_listening", { by: "Sam" }).text).toBe("Sam asked Lumi to stop listening. Lumi stopped.");
    expect(n("stopped_listening", {}).text).toBe("Lumi stopped listening.");
    expect(n("fallback_local", { reason: "failed:browser crashed" }).text).toBe("Lumi couldn't join the call itself, so it's listening on this computer instead.");
    expect(n("platform_changed", { platform: "teams", missing: ["chat"] }).text).toMatch(/^Microsoft Teams changed how it looks/);
    expect(n("muted_by_host", {}).text).toBe("The host muted Lumi. It will answer in the chat instead.");
    expect(n("rejoining", { attempt: 1 }).text).toMatch(/joining again/);
    for (const t of ["stopped_listening", "fallback_local", "platform_changed", "muted_by_host", "rejoining"]) {
      expect(techWordsIn(n(t, { reason: "failed: websocket to server port 9 closed", by: "Sam" }).text)).toEqual([]);
    }
    expect(noticeFor(ev("segment", { id: 1, text: "x" }))).toBeNull();
  });

  it("keeps notices and screen descriptions in the feed", () => {
    let f = emptyFeed("m1");
    f = applyEvent(f, ev("muted_by_host", {}), 1_000);
    f = applyEvent(f, ev("muted_by_host", {}), 2_000); // same notice once
    f = applyEvent(f, ev("rejoining", { attempt: 1 }), 3_000);
    expect(f.notices!.map((x) => x.kind)).toEqual(["muted_by_host", "rejoining"]);
    expect(liveNotices(f, 3_000 + 11 * 60_000)).toEqual([]);

    f = applyEvent(f, ev("screen_description", { text: "A slide titled Hiring plan", asked_by: "Priya" }), 4_000);
    expect(f.screen).toEqual({ text: "A slide titled Hiring plan", at: 4_000, askedBy: "Priya" });
    expect(f.segments.at(-1)).toMatchObject({ source: "screen", text: "A slide titled Hiring plan" });
    // the engine's own screen segment is not added twice
    f = applyEvent(f, ev("segment", { id: 50, source: "screen", text: "A chart" }), 5_000);
    const before = f.segments.length;
    f = applyEvent(f, ev("screen_description", { segment: { id: 50, text: "A chart" } }), 6_000);
    expect(f.segments.length).toBe(before);
    expect(f.screen?.text).toBe("A chart");
  });
});

describe("approvals with kinds", () => {
  it("asks the right question for each tool", () => {
    expect(approvalText({ asker: "Priya", question: "draft the offsite agenda", tool: "create_doc" })).toMatchObject({ lead: "Priya said:", ask: "Can I start a doc for this?", label: "New doc" });
    expect(approvalText({ asker: "Sam", question: "ideas for the launch", tool: "create_board" }).ask).toBe("Can I start a whiteboard for this?");
    expect(approvalText({ asker: "Sam", question: "", tool: "share_recap" })).toMatchObject({ lead: "Sam asked for this.", ask: "Can I share a recap in the call?" });
    expect(approvalText({ question: "venue size", tool: "web_search" }).ask).toBe("Can I search the web for this?");
    expect(approvalTool("something_new").ask).toBe("Is it OK if I do this?");
    expect(approvalChoices("create_doc").map((c) => c.decision)).toEqual(["once", "meeting", "always", "deny"]);
    expect(approvalChoices("create_doc")[0].hint).toMatch(/start a doc/);
  });
});

describe("screen description", () => {
  it("posts the picture as form data and reads the description back", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(url), init: init! };
      return new Response(JSON.stringify({ segment: { id: 3, source: "screen", text: "A slide with three bullet points" } }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    const r = await describeScreen({ backendUrl: "http://127.0.0.1:5000", apiToken: "k" }, "m 1", png, "r7", fetchImpl as unknown as typeof fetch);
    expect(r.text).toBe("A slide with three bullet points");
    expect(seen!.url).toBe("http://127.0.0.1:5000/api/meetings/m%201/screen");
    const body = seen!.init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect((body.get("image") as File).type).toBe("image/png");
    expect(body.get("request_id")).toBe("r7");
    const headers = new Headers(seen!.init.headers);
    expect(headers.get("Authorization")).toBe("Bearer k");
    expect(headers.get("Content-Type")).toBeNull(); // the browser sets the multipart boundary
    expect(screenText({ description: "x" })).toBe("x");
    expect(screenText({ text: "y" })).toBe("y");
    expect(screenText(null)).toBe("");
  });
});

describe("plain words", () => {
  it("finds technical words, whole words only", () => {
    expect(techWordsIn("Cannot reach the backend at http://localhost:8000 (API token)")).toEqual(["backend", "http", "localhost", "API", "token"]);
    expect(techWordsIn("Support report: rapid import of transport")).toEqual([]);
    expect(friendlyText("Meeting not found", "x")).toBe("Meeting not found");
    expect(friendlyText("Invalid API token", "Lumi couldn't do that.")).toBe("Lumi couldn't do that.");
  });
});

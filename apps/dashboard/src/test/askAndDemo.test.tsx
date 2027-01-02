import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip";
import { MeetingsProvider } from "../hooks/useMeetings";
import { api, ApiError, isDemo } from "../lib/api";
import { demoConfig, demoRequest, demoSubscribe, demoTimings, resetDemo } from "../lib/demo/server";
import type { Artifact, LiveEvent, MemoryAnswer } from "../lib/types";
import AskPage, { citationHref, foundNothing } from "../pages/Ask";
import MeetingPage from "../pages/Meeting";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("api client (v3)", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("calls the v3 endpoints of the contract", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({}));
    await api.saveNotes("m 1", "- a");
    await api.unlockNotes("m1");
    await api.saveActionItems("m1", []);
    await api.recap("m1", true);
    await api.createArtifact("m1", { kind: "doc", request: "a plan" });
    await api.updateArtifact("art_1", { title: "T", version: 2 });
    await api.reviseArtifact("art_1", "shorter");
    await api.decideToolApproval("m1", "ta 1", "meeting");
    await api.askMemory({ question: "q", days: 30 });
    await api.setEventChoice("meet.google.com/abc", "join");
    const calls = fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${url} ${init?.body ?? ""}`);
    expect(calls).toEqual([
      'PUT /api/meetings/m%201/notes {"notes":"- a"}',
      "POST /api/meetings/m1/notes/unlock ",
      'PUT /api/meetings/m1/action-items {"items":[]}',
      'POST /api/meetings/m1/recap {"post":true}',
      'POST /api/meetings/m1/artifacts {"kind":"doc","request":"a plan"}',
      'PUT /api/artifacts/art_1 {"title":"T","version":2}',
      'POST /api/artifacts/art_1/revise {"request":"shorter"}',
      'POST /api/meetings/m1/tool-approvals/ta%201 {"decision":"meeting"}',
      'POST /api/memory/ask {"question":"q","days":30}',
      'PUT /api/companion/calendar/events/meet.google.com%2Fabc {"lumi":"join"}',
    ]);
  });

  it("reads list answers in either shape and keeps the 409 detail", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ artifacts: [{ id: "a" }] }));
    expect((await api.artifacts("m1")).map((a) => a.id)).toEqual(["a"]);
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: "t1" }]));
    expect((await api.toolApprovals("m1")).map((a) => a.id)).toEqual(["t1"]);
    fetchMock.mockResolvedValueOnce(jsonResponse({ approvals: [{ id: "t2" }] }));
    expect((await api.toolApprovals("m1")).map((a) => a.id)).toEqual(["t2"]);
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: { current: { id: "art_1", version: 7 } } }, 409));
    const err = (await api.updateArtifact("art_1", { version: 6 }).catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(409);
    expect(err.detail).toEqual({ current: { id: "art_1", version: 7 } });
    expect(err.message).toBe("Someone changed this in the meantime.");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));
    await expect(api.reviseArtifact("art_1", "x")).resolves.toBeUndefined();
  });
});

describe("Ask your meetings", () => {
  afterEach(() => vi.restoreAllMocks());
  const RESULT: MemoryAnswer = {
    answer: "Sam is benchmarking HNSW [1]. The roadmap lists it for Jan 20 [2].",
    citations: [
      { index: 1, meeting_id: "a1", title: "Weekly sync", date: "2026-01-01T10:00:00Z", offset_s: 125.4, quote: "I'll run the benchmark" },
      { index: 2, meeting_id: "b2", title: "Q1 roadmap", date: "2026-01-02T10:00:00Z", offset_s: null, quote: "Benchmark pgvector HNSW" },
    ],
    searched_meetings: 6,
  };

  function renderAsk() {
    return render(
      <MemoryRouter>
        <TooltipProvider>
          <MeetingsProvider enabled={false}><AskPage /></MeetingsProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
  }

  it("renders [n] citations as links to the meeting moment, plus the list of sources", async () => {
    const ask = vi.spyOn(api, "askMemory").mockResolvedValue(RESULT);
    renderAsk();
    fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: "Who is benchmarking HNSW?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith({ question: "Who is benchmarking HNSW?" }));
    const cite = await screen.findByRole("link", { name: "Source 1: Weekly sync at 02:05" });
    expect(cite).toHaveAttribute("href", "/meetings/a1?tab=transcript&t=125");
    const sources = screen.getByRole("list", { name: "Where Lumi found it" });
    expect(within(sources).getAllByRole("link")[1]).toHaveAttribute("href", "/meetings/b2?tab=notes");
    expect(screen.getByText("Looked through 6 meetings")).toBeInTheDocument();
  });

  it("shows a found-nothing state", async () => {
    vi.spyOn(api, "askMemory").mockResolvedValue({ answer: "I found nothing about that in your meetings.", citations: [], searched_meetings: 3 });
    renderAsk();
    fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: "Pizza?" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Your question" }), { key: "Enter" });
    expect(await screen.findByText("Lumi found nothing about that")).toBeInTheDocument();
    expect(foundNothing({ answer: "", citations: [], searched_meetings: 0 })).toBe(true);
    expect(citationHref({ meeting_id: "x y", offset_s: 3 })).toBe("/meetings/x%20y?tab=transcript&t=3");
  });
});

describe("demo mode (v3)", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    demoConfig.latency = 0;
    resetDemo();
    window.history.replaceState(null, "", "/?demo=1");
  });
  afterEach(() => {
    resetDemo();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/?demo=0");
    isDemo();
  });

  it("serves action items, notes lock, recap and calendar choices", async () => {
    const d = await api.meeting("a1f3c9d2");
    expect(d.meeting.action_items?.length).toBeGreaterThan(0);
    const m = await api.saveNotes("a1f3c9d2", "- mine");
    expect(m.notes_locked).toBe(true);
    expect((await api.unlockNotes("a1f3c9d2")).notes_locked).toBe(false);
    const items = d.meeting.action_items!.map((i, n) => (n === 0 ? { ...i, text: "Changed" } : i));
    const saved = await api.saveActionItems("a1f3c9d2", items);
    expect(saved.items[0]).toMatchObject({ text: "Changed", edited: true });
    const recap = await api.recap("a1f3c9d2", false);
    expect(recap.posted).toBe(false);
    expect(recap.text).toContain("Changed");
    // Northwind had outside guests, so a recap is never posted there
    expect((await api.recap("c42d8e17", true)).posted).toBe(false);
    const cal = await api.calendar();
    expect(cal.upcoming!.some((e) => e.has_guests)).toBe(true);
    await api.setEventChoice("evt-design-review", "skip");
    expect((await api.calendar()).upcoming!.find((e) => e.key === "evt-design-review")!.lumi).toBe("skip");
    expect((await api.settings()).companion.event_choices?.["evt-design-review"]).toBe("skip");
  });

  it("drafts an artifact, rejects stale saves with 409 and revises", async () => {
    vi.useFakeTimers();
    const events: LiveEvent[] = [];
    const off = demoSubscribe("b7e21f04", (e) => events.push(e));
    const a = (await api.createArtifact("b7e21f04", { kind: "whiteboard", request: "put the risks on a whiteboard" }))!;
    expect(a.status).toBe("drafting");
    await vi.advanceTimersByTimeAsync(demoTimings.draftMs + 10);
    const ready = await api.artifact(a.id);
    expect(ready.status).toBe("ready");
    expect(ready.content.notes!.length).toBeGreaterThan(0);
    expect(events.filter((e) => e.type === "artifact").map((e) => (e.data as { artifact: Artifact }).artifact.status)).toEqual(["drafting", "ready"]);
    const v2 = await api.updateArtifact(a.id, { title: "Risks", version: ready.version });
    expect(v2.version).toBe(ready.version + 1);
    const err = (await api.updateArtifact(a.id, { title: "Stale", version: ready.version }).catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(409);
    expect((err.detail as { current: Artifact }).current.title).toBe("Risks");
    await api.reviseArtifact(a.id, "add the cost");
    await vi.advanceTimersByTimeAsync(demoTimings.draftMs + 10);
    expect((await api.artifact(a.id)).version).toBe(v2.version + 1);
    expect((await api.artifacts("b7e21f04")).map((x) => x.id)).toContain(a.id);
    off();
  });

  it("asks before searching in the live meeting and answers after an OK", async () => {
    vi.useFakeTimers();
    const events: LiveEvent[] = [];
    const off = demoSubscribe("*", (e) => events.push(e));
    await vi.advanceTimersByTimeAsync(60_000);
    const asked = events.find((e) => e.type === "tool_approval" && (e.data.tool ?? "web_search") === "web_search");
    expect(asked).toBeTruthy();
    const ap = asked!.data as { id: string; meeting_id: string; question: string };
    const webAsks = async () => (await api.toolApprovals(ap.meeting_id)).filter((x) => x.tool === "web_search");
    expect((await webAsks()).map((x) => x.id)).toEqual([ap.id]);
    await api.decideToolApproval(ap.meeting_id, ap.id, "meeting");
    expect(events.some((e) => e.type === "tool_approval_resolved" && e.data.id === ap.id && e.data.decision === "meeting")).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    const answer = events.find((e): e is Extract<LiveEvent, { type: "suggestion" | "interaction" }> => (e.type === "suggestion" || e.type === "interaction") && e.data.question === ap.question);
    expect(answer?.data.used_search).toBe(true);
    expect(await webAsks()).toEqual([]);
    expect((await api.meeting(ap.meeting_id)).meeting.tool_grants?.web_search).toBe("meeting");
    off();
  });

  it("answers questions about past meetings from what was said", async () => {
    const r = (await demoRequest("POST", "/api/memory/ask", { question: "Who is booking Riverside Hall?" })) as MemoryAnswer;
    expect(r.citations.length).toBeGreaterThan(0);
    expect(r.answer).toMatch(/\[1\]/);
    const none = (await demoRequest("POST", "/api/memory/ask", { question: "zebra xylophone" })) as MemoryAnswer;
    expect(none.citations).toEqual([]);
    const scoped = (await demoRequest("POST", "/api/memory/ask", { question: "Riverside Hall booking", meeting_ids: ["b7e21f04"] })) as MemoryAnswer;
    expect(scoped.citations.every((c) => c.meeting_id === "b7e21f04")).toBe(true);
  });
});

describe("meeting page", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    demoConfig.latency = 0;
    resetDemo();
    window.history.replaceState(null, "", "/?demo=1");
    isDemo();
  });
  afterEach(() => {
    resetDemo();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/?demo=0");
    isDemo();
  });

  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <TooltipProvider>
          <MeetingsProvider enabled={false}>
            <Routes><Route path="/meetings/:id" element={<MeetingPage />} /></Routes>
          </MeetingsProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
  }

  it("has notes, action items, docs, transcript and answers tabs after the meeting (no empty whiteboard), with the doc from the meeting", async () => {
    renderAt("/meetings/b7e21f04?tab=docs");
    expect(await screen.findByRole("heading", { name: "Spring launch review", level: 1 })).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((t) => t.textContent?.replace(/\d+$/, "").trim())).toEqual(["Notes", "Action items", "Docs", "Transcript", "Answers"]);
    expect(screen.getByRole("tab", { name: /Docs/ })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue("Spring launch scope");
    expect(screen.getByRole("button", { name: "Copy recap" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share recap in the call" })).not.toBeInTheDocument();
  });

  it("opens a finished meeting on its summary, with one place to share it", async () => {
    renderAt("/meetings/b7e21f04");
    const glance = await screen.findByRole("region", { name: "At a glance" });
    expect(within(glance).getByText("Decisions")).toBeInTheDocument();
    expect(within(glance).getByText("Length")).toBeInTheDocument();
    const share = screen.getByRole("heading", { name: "Share" }).closest("div.rounded-md")!;
    expect(within(share as HTMLElement).getByRole("button", { name: "Copy recap" })).toBeInTheDocument();
    expect(within(share as HTMLElement).getByRole("button", { name: /Email recap/ })).toBeInTheDocument();
    expect(share.querySelector("[data-share-targets]")).not.toBeNull();
    // a number in the summary opens its tab
    fireEvent.click(within(glance).getByRole("button", { name: /Still to do|Action items/ }));
    expect(screen.getByRole("tab", { name: /Action items/ })).toHaveAttribute("aria-selected", "true");
  });

  it("finds words in the transcript and marks them", async () => {
    renderAt("/meetings/b7e21f04?tab=transcript");
    const box = await screen.findByRole("searchbox", { name: "Find in the transcript" });
    const before = document.querySelectorAll("li[id^=seg-]").length;
    fireEvent.change(box, { target: { value: "catalog" } });
    await waitFor(() => expect(document.querySelectorAll("li[id^=seg-] mark").length).toBeGreaterThan(0));
    expect(document.querySelectorAll("li[id^=seg-]").length).toBeLessThan(before);
    fireEvent.change(box, { target: { value: "zzzz-nothing" } });
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
  });

  it("opens the transcript at ?t= and offers sharing the recap while live", async () => {
    renderAt("/meetings/a1f3c9d2?t=300");
    expect(await screen.findByRole("button", { name: "Share recap in the call" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Transcript/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(document.querySelector('li[class*="ring-2"]')).not.toBeNull());
  });
});

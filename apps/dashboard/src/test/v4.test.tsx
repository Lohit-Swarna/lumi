import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TopSearch } from "../components/layout/AppShell";
import { ToolApprovalCard } from "../components/ToolApprovalCard";
import { TooltipProvider } from "../components/ui/tooltip";
import { MeetingsProvider } from "../hooks/useMeetings";
import { api, isDemo } from "../lib/api";
import { DEFAULT_SETTINGS, withDefaults } from "../lib/defaults";
import { demoConfig, demoRequest, LIVE_ID, resetDemo } from "../lib/demo/server";
import { demoEmail, demoRecapEmail, demoSearch, snippetAround } from "../lib/demo/v4";
import { initialLiveState, liveMeetingReducer, participantsOf } from "../lib/meetingReducer";
import { approvalTool, noticeFor } from "../lib/notices";
import { composeLink, mailAppFor } from "../lib/recapEmail";
import { groupHits, highlight, hitLink } from "../lib/search";
import type { AccountStatus, LiveEvent, MeetingDetail, RecapEmail, SearchHit, ToolApproval } from "../lib/types";
import MeetingPage from "../pages/Meeting";
import SearchPage from "../pages/Search";
import { AccountSummary, CallSettings, calendarLine, MemorySettings } from "../pages/settings/Account";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const hit = (p: Partial<SearchHit>): SearchHit => ({ meeting_id: "m1", title: "Sync", date: "2026-12-20T10:00:00Z", kind: "transcript", offset_s: 62.4, snippet: "the venue budget", ...p });

describe("search helpers", () => {
  it("groups hits by meeting in ranked order and links to the right tab and moment", () => {
    const groups = groupHits([hit({}), hit({ meeting_id: "m2", title: "Offsite", kind: "notes", offset_s: null }), hit({ kind: "action_item", offset_s: null }), hit({ meeting_id: "", title: "x" })]);
    expect(groups.map((g) => [g.meeting_id, g.hits.length])).toEqual([["m1", 2], ["m2", 1]]);
    expect(hitLink(hit({}))).toBe("/meetings/m1?tab=transcript&t=62");
    expect(hitLink(hit({ kind: "notes", offset_s: null }))).toBe("/meetings/m1?tab=notes");
    expect(hitLink(hit({ kind: "action_item", offset_s: null }))).toBe("/meetings/m1?tab=actions");
    expect(hitLink(hit({ kind: "doc", offset_s: null, meeting_id: "a b" }))).toBe("/meetings/a%20b?tab=docs");
  });

  it("marks the query's words in a snippet", () => {
    expect(highlight("The Venue budget is 4k", "venue budget")).toEqual([
      { text: "The ", match: false },
      { text: "Venue", match: true },
      { text: " ", match: false },
      { text: "budget", match: true },
      { text: " is 4k", match: false },
    ]);
    expect(highlight("abc", "")).toEqual([{ text: "abc", match: false }]);
    expect(snippetAround("x ".repeat(200) + "needle " + "y ".repeat(200), ["needle"], 40)).toMatch(/^….*needle.*…$/);
  });
});

describe("recap email", () => {
  const recap: RecapEmail = { to: ["sam@acme.com", "lena@acme.com"], subject: "Recap: Sync", body: "Notes so far:\n- a", compose: { gmail: "https://mail.google.com/mail/?view=cm&to=x", outlook: "", mailto: "javascript:alert(1)" } };
  it("opens the mail of the signed-in account, Gmail for Google and Outlook for Microsoft", () => {
    expect(mailAppFor("google")).toBe("gmail");
    expect(mailAppFor("microsoft")).toBe("outlook");
    expect(mailAppFor("claude")).toBe("mailto");
    expect(mailAppFor(undefined)).toBe("mailto");
  });
  it("uses the server's compose links, builds missing ones, and never opens anything else", () => {
    expect(composeLink(recap, "gmail")).toBe("https://mail.google.com/mail/?view=cm&to=x");
    expect(composeLink(recap, "outlook")).toBe("https://outlook.office.com/mail/deeplink/compose?to=sam%40acme.com%2Clena%40acme.com&subject=Recap%3A%20Sync&body=Notes%20so%20far%3A%0A-%20a");
    expect(composeLink(recap, "mailto")).toMatch(/^mailto:sam%40acme\.com,lena%40acme\.com\?subject=Recap/);
  });
});

describe("call events and approvals with kinds", () => {
  const detail = (): MeetingDetail => ({
    meeting: { id: "m1", title: "Sync", url: "", platform: "google_meet", bot_name: "Lumi", status: "in_meeting", status_detail: "", language: "", translate_to: "", voice_replies: false, chat_replies: true, post_translations: false, created_at: "", started_at: null, ended_at: null, summary: null, participants: ["Sam"] },
    segments: [{ id: 1, meeting_id: "m1", created_at: "", offset_s: 5, duration_s: 2, speaker: "Sam", source: "audio", text: "Hi", language: "en", translation: "" }],
    interactions: [],
    notes: "",
    live: true,
    diagnostics: null,
  });

  it("turns them into plain notices", () => {
    const ev = (type: string, data: unknown) => ({ type, meeting_id: "m1", data }) as LiveEvent;
    expect(noticeFor(ev("stopped_listening", { by: "Sam" }))?.text).toBe("Sam asked Lumi to stop listening, so it stopped and left.");
    expect(noticeFor(ev("fallback_local", { reason: "failed:x" }))?.text).toMatch(/listening on your computer instead/);
    expect(noticeFor(ev("platform_changed", { platform: "zoom", missing: [] }))?.text).toMatch(/^Zoom changed how it looks/);
    expect(noticeFor(ev("muted_by_host", {}))?.text).toBe("The host muted Lumi. It answers in the chat instead.");
    expect(noticeFor(ev("rejoining", { attempt: 2 }))?.text).toMatch(/joining again \(try 2\)/);
    let st = liveMeetingReducer(initialLiveState, { type: "load", detail: detail() });
    st = liveMeetingReducer(st, { type: "event", event: ev("muted_by_host", {}), now: 1 });
    st = liveMeetingReducer(st, { type: "event", event: ev("muted_by_host", {}), now: 2 });
    st = liveMeetingReducer(st, { type: "event", event: ev("rejoining", { attempt: 1 }), now: 3 });
    expect(st.notices.map((n) => n.kind)).toEqual(["muted_by_host", "rejoining"]);
  });

  it("adds a screen description once as a 'screen' line, and never counts it as a participant", () => {
    let st = liveMeetingReducer(initialLiveState, { type: "load", detail: detail() });
    const seg = { id: 9, meeting_id: "m1", created_at: "", offset_s: 9, duration_s: 0, speaker: "Screen", source: "screen" as const, text: "A slide", language: "", translation: "" };
    st = liveMeetingReducer(st, { type: "event", event: { type: "segment", meeting_id: "m1", data: seg } });
    st = liveMeetingReducer(st, { type: "event", event: { type: "screen_description", meeting_id: "m1", data: { segment: seg, text: "A slide" } } });
    expect(st.detail!.segments.filter((s) => s.source === "screen")).toHaveLength(1);
    // the engine's shape: {text, segment_id} after the segment event
    st = liveMeetingReducer(st, { type: "event", event: { type: "screen_description", meeting_id: "m1", data: { text: "A slide", segment_id: 9, asked_by: "Sam" } } });
    expect(st.detail!.segments.filter((s) => s.source === "screen")).toHaveLength(1);
    st = liveMeetingReducer(st, { type: "event", event: { type: "screen_description", meeting_id: "m1", data: { description: "A chart" } }, now: 50_000 });
    expect(st.detail!.segments.at(-1)).toMatchObject({ source: "screen", text: "A chart" });
    expect(participantsOf(st.detail!).map((p) => p.name)).toEqual(["Sam"]);
  });

  it("asks the owner about docs, whiteboards and recaps in their own words", async () => {
    expect(approvalTool("create_doc").title).toBe("wants to start a doc");
    expect(approvalTool("other").title).toBe("needs your OK");
    const onDecide = vi.fn(async () => undefined);
    const a: ToolApproval = { id: "t1", meeting_id: "m1", tool: "create_board", question: "ideas for the launch", query: "", asker: "Diego", channel: "voice", expires_at: new Date(Date.now() + 60_000).toISOString() };
    render(<ToolApprovalCard approval={a} onDecide={onDecide} />);
    expect(screen.getByRole("heading", { name: "Lumi wants to start a whiteboard" })).toBeInTheDocument();
    expect(screen.getByText("Start a whiteboard for this?")).toBeInTheDocument();
    expect(screen.queryByText(/search the web/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Don't" }));
    await waitFor(() => expect(onDecide).toHaveBeenCalledWith("deny"));
  });
});

describe("api client (v4)", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/?demo=0");
    isDemo();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("calls the v4 endpoints of the contract", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ results: [hit({})] }));
    expect(await api.search("venue budget", 20)).toHaveLength(1);
    await api.recapEmail("m 1");
    await api.account();
    expect(fetchMock.mock.calls.map(([u, i]) => `${i?.method} ${u}`)).toEqual([
      "GET /api/search?q=venue+budget&limit=20",
      "GET /api/meetings/m%201/recap-email",
      "GET /api/account",
    ]);
  });
});

describe("demo mode (v4)", () => {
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

  it("answers search, the recap email and the account", async () => {
    const hits = await api.search("Riverside");
    expect(hits.length).toBeGreaterThan(1);
    expect(new Set(hits.map((h) => h.kind)).size).toBeGreaterThan(1);
    expect(hits.every((h) => /riverside/i.test(h.snippet))).toBe(true);
    expect(await api.search("zebra xylophone")).toEqual([]);
    const r = await api.recapEmail(LIVE_ID);
    expect(r.subject).toMatch(/^Recap: /);
    expect(r.to).toContain("sam.okafor@harborpine.example");
    expect(r.to).not.toContain("priya.raman@harborpine.example"); // the signed-in user
    expect(r.compose.gmail).toMatch(/^https:\/\/mail\.google\.com\//);
    const acc = (await api.account()) as AccountStatus;
    expect(acc.account?.provider).toBe("google");
    expect(demoEmail("Diego Álvarez")).toBe("diego.alvarez@harborpine.example");
    expect(demoSearch([], [], "x")).toEqual([]);
    expect(demoRecapEmail((await api.meeting(LIVE_ID)) as MeetingDetail).to.length).toBeGreaterThan(1);
    expect(((await demoRequest("POST", `/api/meetings/${LIVE_ID}/screen`)) as { segment: { source: string } }).segment.source).toBe("screen");
  });

  function renderAt(path: string, routes: { path: string; el: React.ReactNode }[]) {
    function Where() {
      const l = useLocation();
      return <div data-testid="where">{l.pathname + l.search}</div>;
    }
    return render(
      <MemoryRouter initialEntries={[path]}>
        <TooltipProvider>
          <MeetingsProvider enabled={false}>
            <Routes>
              {routes.map((r) => <Route key={r.path} path={r.path} element={r.el} />)}
            </Routes>
            <Where />
          </MeetingsProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
  }

  it("search page: results grouped by meeting, each linking to its place", async () => {
    renderAt("/search?q=Riverside", [{ path: "/search", el: <SearchPage /> }]);
    expect(await screen.findByText(/results? in \d+ meetings?/)).toBeInTheDocument();
    const regions = screen.getAllByRole("region");
    expect(regions.length).toBeGreaterThan(0);
    const links = within(regions[0]).getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links[0]).toMatch(/^\/meetings\/[^?]+$/);
    expect(links.slice(1).every((h) => /\/meetings\/[^?]+\?tab=(transcript|notes|actions|docs)/.test(h ?? ""))).toBe(true);
    expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
    expect(links.some((h) => /tab=transcript&t=\d+/.test(h ?? ""))).toBe(true);
  });

  it("the top bar search box opens the search page", async () => {
    renderAt("/", [{ path: "/", el: <TopSearch /> }, { path: "/search", el: <SearchPage /> }]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search meetings" }), { target: { value: "venue budget" } });
    fireEvent.submit(screen.getByRole("searchbox", { name: "Search meetings" }).closest("form")!);
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/search?q=venue%20budget"));
  });

  it("meeting page: screen lines, decisions, owners and the email recap in Gmail for a Google account", async () => {
    const details = await Promise.all((await api.meetings()).map((m) => api.meeting(m.id)));
    const withScreen = details.find((d) => d.segments.some((s) => s.source === "screen"))!;
    expect(withScreen).toBeTruthy();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    renderAt(`/meetings/${withScreen.meeting.id}?tab=transcript`, [{ path: "/meetings/:id", el: <MeetingPage /> }]);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(document.querySelector('li[data-source="screen"]')).not.toBeNull());
    expect(document.querySelector('li[data-source="screen"]')!.textContent).toMatch(/On the screen/);

    fireEvent.click(screen.getByRole("button", { name: /Email recap with Gmail/ }));
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(String(open.mock.calls[0][0])).toMatch(/^https:\/\/mail\.google\.com\/mail\//);

    const notes = screen.getByRole("tab", { name: /Notes/ });
    fireEvent.mouseDown(notes);
    fireEvent.click(notes);
    expect(withScreen.meeting.summary?.decisions.length).toBeGreaterThan(0);
    const decisions = await screen.findByRole("list", { name: "Decisions" });
    expect(within(decisions).getAllByRole("listitem")).toHaveLength(withScreen.meeting.summary!.decisions.length);
    const actions = screen.getByRole("tab", { name: /Action items/ });
    fireEvent.mouseDown(actions);
    fireEvent.click(actions);
    const owners = (withScreen.meeting.action_items ?? []).map((i) => i.owner).filter(Boolean);
    expect(owners.length).toBeGreaterThan(0);
    await waitFor(() => expect(document.querySelector(`[data-owner="${owners[0]}"]`)).not.toBeNull());
    open.mockRestore();
  });

  it("meeting page shows call notices as they arrive", async () => {
    const { emitDemo } = await import("../lib/demo/server");
    renderAt(`/meetings/${LIVE_ID}`, [{ path: "/meetings/:id", el: <MeetingPage /> }]);
    await screen.findByRole("heading", { level: 1 });
    // the demo stream subscribes asynchronously: send until the page shows it (the same notice is kept once)
    await waitFor(() => {
      emitDemo({ type: "muted_by_host", meeting_id: LIVE_ID, data: {} });
      expect(screen.getByText("The host muted Lumi. It answers in the chat instead.")).toBeInTheDocument();
    });
    expect(screen.getByRole("list", { name: "Call updates" })).toBeInTheDocument();
  });
});

describe("Settings (v4)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("has memory and in-call defaults from the contract", () => {
    expect(DEFAULT_SETTINGS.memory).toEqual({ cross_meeting: true });
    expect(DEFAULT_SETTINGS.bot).toEqual({ admission_timeout_s: 600, max_duration_h: 8, alone_timeout_s: 120, headless: true });
    expect(withDefaults({} as never).bot.alone_timeout_s).toBe(120);
  });

  it("memory toggle and in-call choices in plain words", () => {
    const set = vi.fn();
    render(<MemorySettings on set={set} />);
    fireEvent.click(screen.getByRole("switch", { name: /Remember earlier meetings with the same people/ }));
    expect(set).toHaveBeenCalledWith("memory.cross_meeting", false);
    render(<CallSettings bot={DEFAULT_SETTINGS.bot} set={set} />);
    const lobby = screen.getByRole("radiogroup", { name: "Wait to be let in for up to" });
    expect(within(lobby).getByRole("radio", { name: "10 min" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(lobby).getByRole("radio", { name: "30 min" }));
    expect(set).toHaveBeenCalledWith("bot.admission_timeout_s", 1800);
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Leave when everyone else has left, after" })).getByRole("radio", { name: "5 min" }));
    expect(set).toHaveBeenCalledWith("bot.alone_timeout_s", 300);
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Stay in a call at most" })).getByRole("radio", { name: "4 h" }));
    expect(set).toHaveBeenCalledWith("bot.max_duration_h", 4);
  });

  it("account summary: who is signed in, the calendar, and that sign-in lives in the Lumi app", async () => {
    const status: AccountStatus = { account: { provider: "microsoft", email: "sam@acme.com", name: "Sam Lee" }, calendar: { connected: true, provider: "microsoft", last_sync: new Date().toISOString(), error: null } };
    vi.spyOn(api, "account").mockResolvedValue(status);
    render(<AccountSummary />);
    expect(await screen.findByText("Sam Lee")).toBeInTheDocument();
    expect(screen.getByText(/sam@acme\.com · Microsoft account/)).toBeInTheDocument();
    expect(screen.getByText(/Calendar connected/)).toBeInTheDocument();
    expect(screen.getByText(/managed in the Lumi app/)).toBeInTheDocument();
    expect(calendarLine({ account: { provider: "claude", email: "a@b.c", name: "A" }, calendar: { connected: false } })).toMatch(/don't share a calendar/);
    expect(calendarLine({ account: null, calendar: { connected: false } })).toBe("");
  });

  it("account summary when nobody is signed in", async () => {
    vi.spyOn(api, "account").mockResolvedValue({ account: null, calendar: { connected: false } });
    render(<AccountSummary />);
    expect(await screen.findByText(/Not signed in\. Open the Lumi app to sign in with Google, GitHub, Microsoft or Claude\./)).toBeInTheDocument();
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip";
import { MeetingsProvider } from "../hooks/useMeetings";
import { api } from "../lib/api";
import { commandsFor, completion, matchCommands, parseSlash, SLASH_COMMANDS } from "../lib/slashCommands";
import AskPage from "../pages/Ask";

describe("slash commands", () => {
  it("has one entry per server command, and the Ask page only offers what works across meetings", () => {
    expect(SLASH_COMMANDS.map((c) => c.name).sort()).toEqual(
      ["actions", "ask", "board", "doc", "help", "recap", "screen", "search", "stop", "summary", "translate", "web"],
    );
    expect(commandsFor("memory").map((c) => c.name)).toEqual(["search", "help"]);
    const ended = commandsFor("meeting", false).map((c) => c.name);
    expect(ended).not.toContain("stop");
    expect(ended).not.toContain("board");
    expect(ended).toContain("translate");
  });

  it("parses names and aliases, and matches while typing the name only", () => {
    expect(parseSlash("/tr hi hello there")).toMatchObject({ command: { name: "translate" }, arg: "hi hello there" });
    expect(parseSlash("/TODO")).toMatchObject({ command: { name: "actions" }, arg: "" });
    expect(parseSlash("/nope")).toBeNull();
    expect(parseSlash("what about /summary")).toBeNull();
    const all = commandsFor("meeting");
    expect(matchCommands("/", all)).toHaveLength(all.length);
    expect(matchCommands("/s", all).map((c) => c.name).slice(0, 3)).toEqual(["summary", "search", "screen"]);
    expect(matchCommands("/tod", all).map((c) => c.name)).toEqual(["actions"]);
    expect(matchCommands("/summary now", all)).toEqual([]);
    expect(matchCommands("hello", all)).toEqual([]);
    expect(completion(all.find((c) => c.name === "translate")!)).toBe("/translate ");
    expect(completion(all.find((c) => c.name === "summary")!)).toBe("/summary");
  });
});

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

describe("the pop-up list in Ask your meetings", () => {
  afterEach(() => vi.restoreAllMocks());
  function renderAsk() {
    return render(
      <MemoryRouter initialEntries={["/ask"]}>
        <TooltipProvider>
          <MeetingsProvider enabled={false}>
            <Routes>
              <Route path="/ask" element={<AskPage />} />
              <Route path="/search" element={<Where />} />
            </Routes>
          </MeetingsProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
  }

  it("opens on /, moves with the arrow keys, picks with Enter and runs /search on the Search page", async () => {
    const ask = vi.spyOn(api, "askMemory");
    renderAsk();
    const box = screen.getByRole("textbox", { name: "Your question" });
    fireEvent.change(box, { target: { value: "/" } });
    const list = screen.getByRole("listbox", { name: "Commands" });
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([expect.stringMatching(/^\/search <words>/), expect.stringMatching(/^\/help/)]);
    expect(box).toHaveAttribute("aria-controls", list.id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "ArrowDown" }); // wraps around
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box).toHaveValue("/search ");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: "/search vector index" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/search?q=vector%20index"));
    expect(ask).not.toHaveBeenCalled();
  });

  it("closes with Escape and leaves ordinary questions alone", async () => {
    const ask = vi.spyOn(api, "askMemory").mockResolvedValue({ answer: "No.", citations: [], searched_meetings: 1 });
    renderAsk();
    const box = screen.getByRole("textbox", { name: "Your question" });
    fireEvent.change(box, { target: { value: "/he" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: "Did we ship?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(ask).toHaveBeenCalledWith({ question: "Did we ship?" }));
  });
});

describe("the pop-up list in a meeting's Ask box", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    const { resetDemo } = await import("../lib/demo/server");
    resetDemo();
    window.history.replaceState(null, "", "/?demo=0");
    (await import("../lib/api")).isDemo();
  });

  async function renderLive() {
    const { demoConfig, resetDemo } = await import("../lib/demo/server");
    const { isDemo } = await import("../lib/api");
    vi.stubGlobal("fetch", vi.fn());
    demoConfig.latency = 0;
    resetDemo();
    window.history.replaceState(null, "", "/?demo=1");
    isDemo();
    const MeetingPage = (await import("../pages/Meeting")).default;
    render(
      <MemoryRouter initialEntries={["/meetings/a1f3c9d2"]}>
        <TooltipProvider>
          <MeetingsProvider enabled={false}>
            <Routes><Route path="/meetings/:id" element={<MeetingPage />} /></Routes>
          </MeetingsProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
    return screen.findByRole("textbox", { name: "Question" });
  }

  it("sends /summary to Lumi and opens the leave dialog for /stop", async () => {
    const box = await renderLive();
    const ask = vi.spyOn(api, "ask");
    fireEvent.change(box, { target: { value: "/su" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("/summary");
    fireEvent.keyDown(box, { key: "Enter" }); // picks it
    expect(box).toHaveValue("/summary");
    fireEvent.keyDown(box, { key: "Enter" }); // runs it
    await waitFor(() => expect(ask).toHaveBeenCalledWith("a1f3c9d2", "/summary", false));
    fireEvent.change(box, { target: { value: "/stop" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByRole("dialog")).toHaveTextContent(/Remove .* from the meeting\?/);
    vi.unstubAllGlobals();
  });
});

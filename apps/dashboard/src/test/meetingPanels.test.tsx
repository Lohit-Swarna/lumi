import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionItemsPanel } from "../components/meeting/ActionItemsPanel";
import { ArtifactEditor } from "../components/meeting/ArtifactEditor";
import { NotesPanel } from "../components/meeting/NotesPanel";
import { Whiteboard } from "../components/meeting/Whiteboard";
import { secondsLeft, ToolApprovalCard } from "../components/ToolApprovalCard";
import { TooltipProvider } from "../components/ui/tooltip";
import { applyApprovalEvent, stillPending } from "../hooks/useToolApprovals";
import { api, ApiError } from "../lib/api";
import type { Artifact, BoardContent, Meeting, ToolApproval, WorkItem } from "../lib/types";

afterEach(() => vi.restoreAllMocks());

const item = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, text: `Task ${id}`, owner: "Priya", due: "Friday", done: false, source: "lumi", edited: false, ...extra });

function Items({ initial }: { initial: WorkItem[] }) {
  const [items, setItems] = useState(initial);
  return <ActionItemsPanel meetingId="m1" items={items} live botName="Lumi" onChange={setItems} />;
}

describe("<ActionItemsPanel>", () => {
  it("shows who added each item, toggles done and saves the whole list", async () => {
    const save = vi.spyOn(api, "saveActionItems").mockImplementation(async (_id, items) => ({ items }));
    render(<Items initial={[item("a1"), item("a2", { source: "you" })]} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Lumi");
    expect(rows[1]).toHaveTextContent("You");
    fireEvent.click(screen.getByRole("checkbox", { name: "Task a1" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).toBe("m1");
    expect(save.mock.calls[0][1].map((i) => [i.id, i.done])).toEqual([["a1", true], ["a2", false]]);
    expect(screen.getByRole("checkbox", { name: "Task a1" })).toBeChecked();
  });

  it("edits a Lumi item (marked as edited), adds your own and deletes", async () => {
    const save = vi.spyOn(api, "saveActionItems").mockImplementation(async (_id, items) => ({ items }));
    render(<Items initial={[item("a1")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit “Task a1”" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Task" }), { target: { value: "Send the shortlist" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Owner" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][1][0]).toMatchObject({ text: "Send the shortlist", owner: "Sam", source: "lumi", edited: true });
    expect(await screen.findByText("Lumi · edited")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "New action item" }), { target: { value: "Book the venue" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1][1]).toMatchObject({ text: "Book the venue", source: "you" });

    fireEvent.click(screen.getByRole("button", { name: "Delete “Send the shortlist”" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(save.mock.calls[2][1].map((i) => i.text)).toEqual(["Book the venue"]);
  });

  it("puts the list back when saving fails", async () => {
    vi.spyOn(api, "saveActionItems").mockRejectedValue(new ApiError(500, "boom"));
    render(<Items initial={[item("a1")]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Task a1" }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Task a1" })).not.toBeChecked());
  });
});

function Notes({ locked = false }: { locked?: boolean }) {
  const [s, setS] = useState({ notes: "# Plan\n- Lisbon", locked });
  return (
    <MemoryRouter>
      <NotesPanel meetingId="m1" notes={s.notes} locked={s.locked} live botName="Lumi" onChange={(notes, l) => setS({ notes, locked: l })} />
    </MemoryRouter>
  );
}

describe("<NotesPanel>", () => {
  it("renders markdown, saves an edit and then says Lumi won't overwrite it", async () => {
    const saveNotes = vi.spyOn(api, "saveNotes").mockImplementation(async (_id, notes) => ({ notes, notes_locked: true }) as Meeting);
    render(<Notes />);
    expect(screen.getByRole("heading", { name: "Plan" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "- Porto instead" } });
    fireEvent.click(screen.getByRole("button", { name: "Save notes" }));
    await waitFor(() => expect(saveNotes).toHaveBeenCalledWith("m1", "- Porto instead"));
    expect(await screen.findByText("You edited these notes, so Lumi won't overwrite them.")).toBeInTheDocument();
    expect(screen.getByText("Porto instead")).toBeInTheDocument();
  });

  it("hands the notes back to Lumi", async () => {
    const unlock = vi.spyOn(api, "unlockNotes").mockResolvedValue({ notes_locked: false } as Meeting);
    render(<Notes locked />);
    fireEvent.click(screen.getByRole("button", { name: "Let Lumi keep updating" }));
    await waitFor(() => expect(unlock).toHaveBeenCalledWith("m1"));
    await waitFor(() => expect(screen.queryByText(/won't overwrite them/)).not.toBeInTheDocument());
  });
});

const BOARD: BoardContent = {
  groups: ["Options", "Decisions"],
  notes: [
    { id: "n1", text: "Lisbon", x: 40, y: 60, color: "yellow", group: "Options" },
    { id: "n2", text: "Porto", x: 40, y: 200, color: "green", group: "Options" },
  ],
};

function Board({ onChange }: { onChange?: (b: BoardContent) => void }) {
  const [b, setB] = useState(BOARD);
  return <Whiteboard board={b} label="Whiteboard: Venues" onChange={(n) => { setB(n); onChange?.(n); }} />;
}

describe("<Whiteboard>", () => {
  it("shows groups as labelled columns and notes as focusable buttons", () => {
    render(<Board />);
    const board = screen.getByRole("group", { name: "Whiteboard: Venues" });
    expect(within(board).getByText("Options")).toBeInTheDocument();
    expect(within(board).getByText("Decisions")).toBeInTheDocument();
    const note = screen.getByRole("button", { name: "Note: Lisbon, in Options" });
    expect(note).toHaveAttribute("tabindex", "0");
  });

  it("moves the focused note with the arrow keys (Shift for bigger steps) and regroups it", () => {
    const onChange = vi.fn();
    render(<Board onChange={onChange} />);
    const note = screen.getByRole("button", { name: "Note: Lisbon, in Options" });
    note.focus();
    fireEvent.keyDown(note, { key: "ArrowRight" });
    expect(onChange.mock.lastCall![0].notes[0]).toMatchObject({ x: 50, y: 60 });
    fireEvent.keyDown(screen.getByRole("button", { name: /Note: Lisbon/ }), { key: "ArrowDown", shiftKey: true });
    expect(onChange.mock.lastCall![0].notes[0]).toMatchObject({ x: 50, y: 110 });
    for (let i = 0; i < 12; i++) fireEvent.keyDown(screen.getByRole("button", { name: /Note: Lisbon/ }), { key: "ArrowRight", shiftKey: true });
    expect(onChange.mock.lastCall![0].notes[0].group).toBe("Decisions");
  });

  it("Enter edits, Enter saves the text, Delete removes", () => {
    const onChange = vi.fn();
    render(<Board onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /Note: Lisbon/ }), { key: "Enter" });
    const box = screen.getByRole("textbox", { name: "Note text" });
    fireEvent.change(box, { target: { value: "Lisbon in May" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange.mock.lastCall![0].notes[0].text).toBe("Lisbon in May");
    fireEvent.keyDown(screen.getByRole("button", { name: /Note: Porto/ }), { key: "Delete" });
    expect(onChange.mock.lastCall![0].notes.map((n: { id: string }) => n.id)).toEqual(["n1"]);
  });

  it("double-click edits; adds a note and changes the colour of the selected one", () => {
    const onChange = vi.fn();
    render(<Board onChange={onChange} />);
    fireEvent.doubleClick(screen.getByRole("button", { name: /Note: Porto/ }));
    expect(screen.getByRole("textbox", { name: "Note text" })).toHaveValue("Porto");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Note text" }), { key: "Escape" });
    fireEvent.focus(screen.getByRole("button", { name: /Note: Porto/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Blue" }));
    expect(onChange.mock.lastCall![0].notes[1].color).toBe("blue");
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    const box = screen.getByRole("textbox", { name: "Note text" });
    fireEvent.change(box, { target: { value: "Madeira" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const last = onChange.mock.lastCall![0] as BoardContent;
    expect(last.notes).toHaveLength(3);
    expect(last.notes[2]).toMatchObject({ text: "Madeira", group: "Options" });
  });

  it("drags a note with the pointer", () => {
    const onChange = vi.fn();
    render(<Board onChange={onChange} />);
    const note = screen.getByRole("button", { name: /Note: Lisbon/ });
    fireEvent.pointerDown(note, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(note, { pointerId: 1, clientX: 160, clientY: 130 });
    fireEvent.pointerMove(note, { pointerId: 1, clientX: 200, clientY: 140 });
    fireEvent.pointerUp(note, { pointerId: 1, clientX: 200, clientY: 140 });
    expect(onChange.mock.lastCall![0].notes[0]).toMatchObject({ x: 140, y: 100 });
  });
});

const doc = (extra: Partial<Artifact> = {}): Artifact => ({
  id: "art1", meeting_id: "m1", kind: "doc", title: "Offsite plan", status: "ready", request: "draft a plan", requested_by: "Priya",
  created_at: "2026-01-01T10:00:00Z", updated_at: "2026-01-01T10:00:00Z", version: 3, error: "", content: { markdown: "# Plan" }, ...extra,
});

function Editor({ initial, onSaved }: { initial: Artifact; onSaved?: (a: Artifact) => void }) {
  const [a, setA] = useState(initial);
  return <TooltipProvider><ArtifactEditor artifact={a} botName="Lumi" saveDelay={0} onSaved={(n) => { setA(n); onSaved?.(n); }} onRemoved={() => {}} /></TooltipProvider>;
}

describe("<ArtifactEditor>", () => {
  it("saves a doc with the version it started from", async () => {
    const update = vi.spyOn(api, "updateArtifact").mockImplementation(async (_id, body) => doc({ title: body.title, content: body.content, version: body.version + 1 }));
    render(<Editor initial={doc()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Write" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Doc text" }), { target: { value: "# Plan\n- Lisbon" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith("art1", { title: "Offsite plan", content: { markdown: "# Plan\n- Lisbon" }, version: 3 }));
    expect(await screen.findByText(/Version 4/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("on a 409 shows the newer version and lets you keep yours", async () => {
    const newer = doc({ version: 5, content: { markdown: "# Plan\n- Porto (from Sam)" } });
    const update = vi
      .spyOn(api, "updateArtifact")
      .mockRejectedValueOnce(new ApiError(409, "changed", { current: newer }))
      .mockImplementationOnce(async (_id, body) => doc({ content: body.content, version: body.version + 1 }));
    render(<Editor initial={doc()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Write" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Doc text" }), { target: { value: "# Plan\n- Lisbon" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert", { name: "Newer version" });
    expect(alert).toHaveTextContent("Porto (from Sam)");
    fireEvent.click(within(alert).getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(update).toHaveBeenLastCalledWith("art1", { title: "Offsite plan", content: { markdown: "# Plan\n- Lisbon" }, version: 5 }));
    await waitFor(() => expect(screen.queryByRole("alert", { name: "Newer version" })).not.toBeInTheDocument());
  });

  it("on a 409 can take the newer version instead", async () => {
    const newer = doc({ version: 5, content: { markdown: "- Porto (from Sam)" } });
    vi.spyOn(api, "updateArtifact").mockRejectedValueOnce(new ApiError(409, "changed", { current: newer }));
    render(<Editor initial={doc()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Write" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Doc text" }), { target: { value: "mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use the newer version" }));
    fireEvent.click(screen.getByRole("radio", { name: "Write" }));
    expect(screen.getByRole("textbox", { name: "Doc text" })).toHaveValue("- Porto (from Sam)");
    expect(screen.getByText(/Version 5/)).toBeInTheDocument();
  });

  it("asks Lumi to revise and shows the drafting state", async () => {
    const revise = vi.spyOn(api, "reviseArtifact").mockResolvedValue(doc({ status: "drafting" }));
    render(<Editor initial={doc()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Ask Lumi to revise" }), { target: { value: "add a budget" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask Lumi to revise" }));
    await waitFor(() => expect(revise).toHaveBeenCalledWith("art1", "add a budget"));
    expect(await screen.findByText("Lumi is revising this doc…")).toBeInTheDocument();
  });

  it("saves a whiteboard by itself after a change", async () => {
    const update = vi.spyOn(api, "updateArtifact").mockImplementation(async (_id, body) => ({ ...doc(), kind: "whiteboard", content: body.content!, version: body.version + 1 }));
    render(<Editor initial={doc({ kind: "whiteboard", content: BOARD })} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /Note: Porto/ }), { key: "Delete" });
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    const sent = update.mock.calls[0][1];
    expect(sent.version).toBe(3);
    expect((sent.content as BoardContent).notes.map((n) => n.id)).toEqual(["n1"]);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });
});

describe("tool approvals", () => {
  const approval = (extra: Partial<ToolApproval> = {}): ToolApproval => ({
    id: "t1", meeting_id: "m1", tool: "web_search", question: "What's the weather in Lisbon in May?", query: "lisbon weather may",
    asker: "Priya", channel: "voice", expires_at: new Date(Date.now() + 75_000).toISOString(), ...extra,
  });

  it("shows who asked, the question, a countdown and the four answers", async () => {
    const onDecide = vi.fn(async () => {});
    render(<MemoryRouter><ToolApprovalCard approval={approval()} onDecide={onDecide} /></MemoryRouter>);
    expect(screen.getByRole("region", { name: "Lumi wants to search the web" })).toBeInTheDocument();
    expect(screen.getByText("Priya asked")).toBeInTheDocument();
    expect(screen.getByText("What's the weather in Lisbon in May?")).toBeInTheDocument();
    expect(screen.getByText(/01:1[45] left/)).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Allow once", "Allow for this meeting", "Always allow", "Don't search"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Allow for this meeting" })));
    expect(onDecide).toHaveBeenCalledWith("meeting");
  });

  it("an expired approval disables the answers and tells the parent", () => {
    const onExpired = vi.fn();
    render(<MemoryRouter><ToolApprovalCard approval={approval({ expires_at: new Date(Date.now() - 1000).toISOString() })} onDecide={vi.fn()} onExpired={onExpired} /></MemoryRouter>);
    expect(screen.getByText("Lumi answered without searching.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Allow once" })).toBeDisabled();
    expect(onExpired).toHaveBeenCalled();
    expect(secondsLeft("nonsense")).toBe(0);
  });

  it("keeps the pending list in step with the events", () => {
    let list = applyApprovalEvent([], { type: "tool_approval", meeting_id: "m1", data: approval() });
    list = applyApprovalEvent(list, { type: "tool_approval", meeting_id: "m2", data: approval({ id: "t2", meeting_id: "" }) });
    expect(list.map((a) => [a.id, a.meeting_id])).toEqual([["t1", "m1"], ["t2", "m2"]]);
    list = applyApprovalEvent(list, { type: "tool_approval_resolved", meeting_id: "m1", data: { id: "t1", decision: "once" } });
    expect(list.map((a) => a.id)).toEqual(["t2"]);
    expect(stillPending([approval({ expires_at: new Date(Date.now() - 1).toISOString() }), approval({ id: "t3" })]).map((a) => a.id)).toEqual(["t3"]);
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShareDialog } from "../components/meeting/ShareMenu";
import { Toaster } from "../components/ui/toast";
import { TooltipProvider } from "../components/ui/tooltip";
import { api } from "../lib/api";
import { demoRequest, LIVE_ID, resetDemo } from "../lib/demo/server";
import { GOOGLE_DOCS_NEW, menuTargets, shareLine } from "../lib/sharing";
import type { ShareConnection, SharePreview } from "../lib/types";
import { SharingSettings } from "../pages/settings/Sharing";

const conn = (p: Partial<ShareConnection>): ShareConnection => ({
  id: "slack", label: "Slack", kind: "message", help_url: "", connected: false, values: {}, secrets_set: {}, destination: "", connected_at: null,
  fields: [
    { key: "webhook_url", label: "Webhook address", secret: true, required: true, placeholder: "https://hooks.slack.com/services/…", hint: "" },
    { key: "channel", label: "Channel name", secret: false, required: false, placeholder: "#team-notes", hint: "" },
  ],
  ...p,
});

const preview = (p: Partial<SharePreview>): SharePreview => ({
  target: "slack", label: "Slack", kind: "message", destination: "Slack #team", connected: true,
  include: { summary: true, decisions: true, action_items: true, questions: true, notes: false, docs: false, transcript: false },
  markdown: "# Offsite planning\n\n## Decisions\n\n- Lisbon in March\n", tasks: [], all_items: [], warnings: [], empty: false, preview_id: "p1",
  ...p,
});

function wrap(ui: React.ReactNode) {
  return render(<MemoryRouter><TooltipProvider>{ui}<Toaster /></TooltipProvider></MemoryRouter>);
}

afterEach(() => vi.restoreAllMocks());

describe("sharing helpers", () => {
  it("lists copying always and other apps once they're set up", () => {
    const { ready, notSetUp } = menuTargets([conn({ connected: true }), conn({ id: "notion", label: "Notion", kind: "page" })]);
    expect(ready.map((t) => t.id)).toEqual(["markdown", "google_docs", "slack"]);
    expect(notSetUp.map((t) => t.id)).toEqual(["discord", "notion", "confluence", "linear", "jira", "github", "todoist", "asana", "trello", "clickup", "hubspot", "salesforce", "webhook"]);
    expect(menuTargets(undefined).ready.map((t) => t.id)).toEqual(["markdown", "google_docs"]);
  });

  it("describes a share in one line", () => {
    expect(shareLine({ label: "Slack", destination: "Slack #team", count: null })).toBe("Sent to Slack #team");
    expect(shareLine({ label: "Linear", destination: "Linear team ENG", count: 3 })).toBe("3 tasks in Linear team ENG");
  });
});

describe("the share dialog", () => {
  it("shows exactly what goes, and sends it with the preview's id", async () => {
    const pv = vi.spyOn(api, "sharePreview").mockResolvedValue(preview({ warnings: ["People from outside your team were in this meeting."] }));
    const send = vi.spyOn(api, "share").mockResolvedValue({ url: null, message: "Posted to Slack #team.", entry: { at: "", target: "slack", label: "Slack", destination: "Slack #team", url: null, count: null } });
    const onClose = vi.fn();
    wrap(<ShareDialog meetingId="m1" target="slack" onClose={onClose} />);
    expect(await screen.findByLabelText("Preview")).toHaveTextContent("Lisbon in March");
    expect(screen.getByText(/outside your team/)).toBeInTheDocument();
    expect(screen.getByLabelText("Transcript")).not.toBeChecked();
    fireEvent.click(screen.getByLabelText("Live notes"));
    await waitFor(() => expect(pv).toHaveBeenLastCalledWith("m1", expect.objectContaining({ target: "slack", include: expect.objectContaining({ notes: true }) })));
    fireEvent.click(screen.getByRole("button", { name: "Send to Slack #team" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("m1", expect.objectContaining({ target: "slack", preview_id: "p1" })));
    expect(onClose).toHaveBeenCalled();
    expect(await screen.findByText("Posted to Slack #team.")).toBeInTheDocument();
  });

  it("can't send to an app that isn't set up", async () => {
    vi.spyOn(api, "sharePreview").mockResolvedValue(preview({ target: "notion", label: "Notion", kind: "page", destination: "Notion", connected: false, warnings: ["Notion isn't set up yet. Add it in Settings > Sharing."] }));
    const send = vi.spyOn(api, "share");
    wrap(<ShareDialog meetingId="m1" target="notion" onClose={() => {}} />);
    const btn = await screen.findByRole("button", { name: "Send to Notion" });
    expect(btn).toBeDisabled();
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings#sharing");
    expect(send).not.toHaveBeenCalled();
  });

  it("lets the person pick which action items become tasks", async () => {
    const items = [{ id: "a1", title: "Send the contract", owner: "Priya", due: "" }, { id: "a2", title: "Book flights", owner: "", due: "Friday" }];
    const pv = vi.spyOn(api, "sharePreview").mockImplementation(async (_id, body) => preview({
      target: "linear", label: "Linear", kind: "tasks", destination: "Linear team ENG", all_items: items,
      tasks: items.filter((i) => !body.item_ids || body.item_ids.includes(i.id)),
    }));
    const send = vi.spyOn(api, "share").mockResolvedValue({ url: "https://linear.app/x", message: "Added 1 task to Linear team ENG.", entry: { at: "", target: "linear", label: "Linear", destination: "Linear team ENG", url: null, count: 1 } });
    wrap(<ShareDialog meetingId="m1" target="linear" onClose={() => {}} />);
    expect(await screen.findByRole("button", { name: "Add 2 tasks" })).toBeEnabled();
    fireEvent.click(screen.getByLabelText(/Book flights/));
    await waitFor(() => expect(pv).toHaveBeenLastCalledWith("m1", expect.objectContaining({ item_ids: ["a1"] })));
    fireEvent.click(await screen.findByRole("button", { name: "Add 1 task" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("m1", expect.objectContaining({ target: "linear", item_ids: ["a1"] })));
  });

  it("copies the notes and opens a new Google Doc, sending nothing", async () => {
    vi.spyOn(api, "sharePreview").mockResolvedValue(preview({ target: "google_docs", label: "Google Docs", kind: "copy", destination: "Google Docs", html: "<h1>Offsite planning</h1>" }));
    const send = vi.spyOn(api, "share");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    wrap(<ShareDialog meetingId="m1" target="google_docs" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy and open Google Docs" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(GOOGLE_DOCS_NEW, "_blank", "noopener,noreferrer"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("# Offsite planning"));
    expect(send).not.toHaveBeenCalled();
  });
});

describe("Settings > Sharing", () => {
  it("saves a connection, checks it, and never shows a saved key", async () => {
    vi.spyOn(api, "shareConnections").mockResolvedValue([conn({ connected: true, secrets_set: { webhook_url: true }, values: { webhook_url: "", channel: "#team" }, destination: "Slack #team" })]);
    const save = vi.spyOn(api, "connectShare").mockResolvedValue(conn({ connected: true }));
    const test = vi.spyOn(api, "testShare").mockResolvedValue({ ok: true, message: "The webhook address looks right." });
    wrap(<SharingSettings />);
    expect(await screen.findByText("Slack #team")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const secret = screen.getByLabelText("Webhook address");
    expect(secret).toHaveAttribute("type", "password");
    expect(secret).toHaveValue("");
    expect(secret).toHaveAttribute("placeholder", "Saved. Leave empty to keep it.");
    fireEvent.click(screen.getByRole("button", { name: "Save and check" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("slack", { webhook_url: "", channel: "#team" }));
    await waitFor(() => expect(test).toHaveBeenCalledWith("slack"));
  });

  it("groups the places by what they do", async () => {
    vi.spyOn(api, "shareConnections").mockResolvedValue([
      conn({}),
      conn({ id: "discord", label: "Discord" }),
      conn({ id: "asana", label: "Asana", kind: "tasks" }),
      conn({ id: "hubspot", label: "HubSpot", kind: "crm", connected: true, destination: "HubSpot deal 42" }),
      conn({ id: "webhook", label: "Webhook", kind: "webhook" }),
    ]);
    wrap(<SharingSettings />);
    const chat = await screen.findByRole("region", { name: "Chat" });
    expect(chat).toHaveTextContent("Slack");
    expect(chat).toHaveTextContent("Discord");
    expect(screen.getByRole("region", { name: "Task tools" })).toHaveTextContent("Asana");
    expect(screen.getByRole("region", { name: "CRM" })).toHaveTextContent("HubSpot deal 42");
    expect(screen.getByRole("region", { name: "Automation" })).toHaveTextContent("Zapier, Make");
    expect(screen.queryByRole("region", { name: "Docs and wikis" })).toBeNull();
  });
});

describe("webhook preview", () => {
  it("shows the JSON that would be sent", async () => {
    vi.spyOn(api, "sharePreview").mockResolvedValue(preview({
      target: "webhook", label: "Webhook", kind: "webhook", destination: "Webhook (Zapier)",
      payload: { event: "meeting.shared", decisions: ["Lisbon in March"], markdown: "# Offsite planning" },
    }));
    wrap(<ShareDialog meetingId="m1" target="webhook" onClose={() => {}} />);
    const pre = await screen.findByLabelText("Preview");
    expect(pre).toHaveTextContent('"event": "meeting.shared"');
    expect(pre).toHaveTextContent("Lisbon in March");
    expect(screen.getByRole("button", { name: "Send to Webhook (Zapier)" })).toBeEnabled();
  });
});

describe("demo", () => {
  it("copies but doesn't send", async () => {
    resetDemo();
    const conns = (await demoRequest("GET", "/api/sharing/connections")) as { connections: ShareConnection[] };
    expect(conns.connections.every((c) => !c.connected)).toBe(true);
    const md = (await demoRequest("POST", `/api/meetings/${LIVE_ID}/share/preview`, { target: "markdown" })) as SharePreview;
    expect(md.kind).toBe("copy");
    expect(md.markdown.startsWith("# ")).toBe(true);
    await expect(demoRequest("POST", `/api/meetings/${LIVE_ID}/share`, { target: "slack" })).rejects.toThrow(/demo/);
  });
});

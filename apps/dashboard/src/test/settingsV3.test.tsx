import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../lib/api";
import { DEFAULT_COMPANION, DEFAULT_SETTINGS, withDefaults } from "../lib/defaults";
import type { CalendarStatus } from "../lib/types";
import { CalendarSettings, upcomingEvents } from "../pages/settings/Calendar";
import { cleanDomain, GuestsSettings } from "../pages/settings/Guests";
import { JoiningSettings } from "../pages/settings/Joining";
import { ToolsSettings } from "../pages/settings/Tools";

afterEach(() => vi.restoreAllMocks());

describe("v3 defaults", () => {
  it("answers in writing by default, asks before searching, guests get notes only, joining is automatic", () => {
    expect(DEFAULT_SETTINGS.assistant.voice_replies).toBe(false);
    expect(DEFAULT_SETTINGS.tools).toEqual({ web_search: "ask", approval_timeout_s: 90 });
    expect(DEFAULT_SETTINGS.guests).toEqual({ mode: "notes_only", team_domains: [], team_names: [] });
    expect(DEFAULT_COMPANION.join_mode).toBe("auto");
    // an older server without the v3 blocks still gets a complete form
    expect(withDefaults({ assistant: { bot_name: "Iris", response_policy: "auto", voice_replies: true, chat_replies: true } } as never).tools.web_search).toBe("ask");
  });
});

describe("Settings > Joining (v3)", () => {
  it("offers Automatic as a join mode and reminds about consent", () => {
    const set = vi.fn();
    render(<JoiningSettings c={structuredClone(DEFAULT_COMPANION)} botName="Lumi" set={set} onPause={vi.fn()} />);
    const group = screen.getByRole("radiogroup", { name: "How Lumi joins" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.querySelector("span span")?.textContent)).toEqual(["Automatic", "Listen on this computer", "Join as a visible participant"]);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveTextContent("Join as a participant when it can, otherwise listen on this computer.");
    expect(screen.getByText("Make sure everyone on the call is OK with being transcribed before you add Lumi or turn on automatic joining.")).toBeInTheDocument();
    fireEvent.click(radios[1]);
    expect(set).toHaveBeenCalledWith("companion.join_mode", "listen_local");
  });
});

describe("Settings > Tools", () => {
  it("picks when Lumi may search the web and how long it waits", () => {
    const set = vi.fn();
    render(<ToolsSettings tools={{ web_search: "ask", approval_timeout_s: 90 }} set={set} />);
    const group = screen.getByRole("radiogroup", { name: "Web search" });
    expect(within(group).getAllByRole("radio").map((r) => r.querySelector("span span")?.textContent)).toEqual(["Ask first", "Always allow", "Never"]);
    fireEvent.click(within(group).getByRole("radio", { name: /^Never/ }));
    expect(set).toHaveBeenCalledWith("tools.web_search", "never");
    fireEvent.click(screen.getByRole("radio", { name: "2 min" }));
    expect(set).toHaveBeenCalledWith("tools.approval_timeout_s", 120);
  });
});

describe("Settings > Guests", () => {
  it("has the three modes with notes only first", () => {
    const set = vi.fn();
    render(<GuestsSettings guests={{ mode: "notes_only", team_domains: [], team_names: [] }} set={set} />);
    const radios = within(screen.getByRole("radiogroup", { name: "When outside guests are in a call" })).getAllByRole("radio");
    expect(radios.map((r) => r.querySelector("span span")?.textContent)).toEqual(["Take notes only, don't reply in chat", "Treat like everyone", "Stay out of calls with outside guests"]);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/With no list, nobody counts as a guest/)).toBeInTheDocument();
    fireEvent.click(radios[2]);
    expect(set).toHaveBeenCalledWith("guests.mode", "stay_out");
  });

  it("adds team domains (cleaned up) and names, and refuses things that aren't domains", () => {
    const set = vi.fn();
    render(<GuestsSettings guests={{ mode: "notes_only", team_domains: ["acme.com"], team_names: ["Priya Shah"] }} set={set} />);
    const domains = screen.getByRole("textbox", { name: "Team email domains" });
    fireEvent.change(domains, { target: { value: "not a domain" } });
    fireEvent.keyDown(domains, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent("email domain");
    fireEvent.change(domains, { target: { value: "@Northwind.Example" } });
    fireEvent.keyDown(domains, { key: "Enter" });
    expect(set).toHaveBeenCalledWith("guests.team_domains", ["acme.com", "northwind.example"]);
    const names = screen.getByRole("textbox", { name: "Team member names" });
    fireEvent.change(names, { target: { value: "Sam Okafor, Lena Fischer" } });
    fireEvent.keyDown(names, { key: "Enter" });
    expect(set).toHaveBeenCalledWith("guests.team_names", ["Priya Shah", "Sam Okafor", "Lena Fischer"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove acme.com" }));
    expect(set).toHaveBeenCalledWith("guests.team_domains", []);
    expect(cleanDomain("https://www.acme.co.uk/x")).toBe("www.acme.co.uk");
    expect(cleanDomain("localhost")).toBe("");
  });
});

const CAL: CalendarStatus = {
  calendars: [{ index: 0, host: "calendar.google.com", ok: true }],
  events: 2,
  upcoming: [
    { key: "k2", title: "Acme check-in", start: new Date(Date.now() + 86_400_000).toISOString(), app: "google_meet", attendees: ["a@team.example", "b@acme.example"], has_guests: true, lumi: "auto" },
    { key: "k1", title: "Design review", start: new Date(Date.now() + 3_600_000).toISOString(), app: "teams", attendees: ["a@team.example"], has_guests: false, lumi: "join" },
  ],
};

describe("Settings > Upcoming meetings", () => {
  it("lists events soonest first, marks outside guests and saves a choice right away", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(structuredClone(CAL));
    const put = vi.spyOn(api, "setEventChoice").mockResolvedValue({});
    render(<CalendarSettings />);
    const list = await screen.findByRole("list", { name: "Upcoming meetings" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Design review");
    expect(rows[1]).toHaveTextContent("Outside guests");
    const choice = within(rows[0]).getByRole("radiogroup", { name: "Design review: what Lumi does" });
    expect(within(choice).getAllByRole("radio").map((r) => r.textContent)).toEqual(["Ask me", "Join automatically", "Skip"]);
    expect(within(choice).getByRole("radio", { name: "Join automatically" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(rows[1]).getByRole("radio", { name: "Skip" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("k2", "skip"));
    expect(within(rows[1]).getByRole("radio", { name: "Skip" })).toHaveAttribute("aria-checked", "true");
  });

  it("puts the choice back when saving fails", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(structuredClone(CAL));
    vi.spyOn(api, "setEventChoice").mockRejectedValue(new ApiError(500, "nope"));
    render(<CalendarSettings />);
    const list = await screen.findByRole("list", { name: "Upcoming meetings" });
    const row = within(list).getAllByRole("listitem")[1];
    fireEvent.click(within(row).getByRole("radio", { name: "Join automatically" }));
    await waitFor(() => expect(within(row).getByRole("radio", { name: "Ask me" })).toHaveAttribute("aria-checked", "true"));
  });

  it("explains an empty or missing calendar, and reads the list from either key", async () => {
    vi.spyOn(api, "calendar").mockRejectedValue(new ApiError(404, "Not Found"));
    render(<CalendarSettings />);
    expect(await screen.findByText("This server can't list calendar events yet.")).toBeInTheDocument();
    expect(upcomingEvents({ events: CAL.upcoming }).map((e) => e.key)).toEqual(["k1", "k2"]);
    expect(upcomingEvents({ events: 3 })).toEqual([]);
  });
});

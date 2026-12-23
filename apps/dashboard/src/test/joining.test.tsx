import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPANION } from "../lib/defaults";
import type { CompanionSettings } from "../lib/types";
import { JoiningSettings } from "../pages/settings/Joining";

function setup(patch: Partial<CompanionSettings> = {}) {
  const set = vi.fn();
  const onPause = vi.fn();
  const c = { ...structuredClone(DEFAULT_COMPANION), ...patch };
  render(<JoiningSettings c={c} botName="Lumi" set={set} onPause={onPause} />);
  return { set, onPause };
}

describe("Settings > Joining", () => {
  it("shows the five permission levels as radio cards, with Always ask selected by default", () => {
    setup();
    const group = screen.getByRole("radiogroup", { name: "When a meeting starts" });
    const radios = Array.from(group.querySelectorAll('[role="radio"]'));
    expect(radios.map((r) => r.querySelector("span span")?.textContent)).toEqual([
      "Always ask",
      "Join without asking",
      "Join meetings on my calendar, ask for the rest",
      "Join quietly",
      "Never join",
    ]);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
  });

  it("selecting a level and a join mode updates the draft", () => {
    const { set } = setup();
    fireEvent.click(screen.getByRole("radio", { name: /^Join quietly/ }));
    expect(set).toHaveBeenCalledWith("companion.join_policy", "quiet");
    fireEvent.click(screen.getByRole("radio", { name: /^Join as a visible participant/ }));
    expect(set).toHaveBeenCalledWith("companion.join_mode", "participant_bot");
  });

  it("validates calendar links: http is refused, https is added", () => {
    const { set } = setup();
    const box = screen.getByRole("textbox", { name: "Calendar link" });
    fireEvent.change(box, { target: { value: "http://calendar.example.com/a.ics" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("alert")).toHaveTextContent("https://");
    expect(set).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "https://calendar.example.com/a.ics" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(set).toHaveBeenCalledWith("companion.calendar_ics_urls", ["https://calendar.example.com/a.ics"]);
  });

  it("removes a calendar link", () => {
    const { set } = setup({ calendar_ics_urls: ["https://a.example.com/x.ics", "https://b.example.com/y.ics"] });
    fireEvent.click(screen.getByRole("button", { name: /Remove calendar a\.example\.com/ }));
    expect(set).toHaveBeenCalledWith("companion.calendar_ics_urls", ["https://b.example.com/y.ics"]);
  });

  it("pauses for an hour and resumes", () => {
    const { onPause } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Pause for 1 hour" }));
    const until = Date.parse(onPause.mock.calls[0][0]);
    expect(until - Date.now()).toBeGreaterThan(3500_000);
    expect(until - Date.now()).toBeLessThanOrEqual(3600_000);
  });

  it("shows the paused state with Resume", () => {
    const { onPause } = setup({ snooze_until: new Date(Date.now() + 30 * 60_000).toISOString() });
    expect(screen.getByText(/^Paused until today at|^Paused until tomorrow at/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume now" }));
    expect(onPause).toHaveBeenCalledWith(null);
  });

  it("explains that two switches only apply in the desktop app", () => {
    setup();
    expect(screen.getByText("These two only apply in the Lumi desktop app.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Show Lumi on screen/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Open Lumi when I sign in/)).toBeInTheDocument();
  });
});

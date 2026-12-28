/** The product copy covers what Lumi does (v3), in plain words. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { FAQ } from "./FAQ";
import { FEATURES, Features, SEARCH_CHOICES } from "./Features";
import { HowItWorks } from "./HowItWorks";
import { Permissions } from "./Permissions";
import { JOIN_WAYS, LEVELS } from "./permissions";
import { POINTS, Privacy } from "./Privacy";

beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList) as typeof window.matchMedia;
  class IO {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= IO;
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= IO;
});

afterEach(cleanup);

const text = () => document.body.textContent ?? "";

describe("features", () => {
  it("covers everything Lumi does in a meeting", () => {
    render(<Features />);
    const titles = FEATURES.map((f) => f.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        "Builds docs and whiteboards while you talk",
        "Asks before it searches the web",
        "Joins as its own participant",
        "Describes the shared screen",
        "Remembers the people you meet",
        "\u201cLumi, stop listening\u201d",
        "Recap by your own email",
        "Answers in writing",
        "Notes and action items, live",
        "A recap before the call ends",
        "A page for every meeting",
        "Ask your past meetings",
        "Add it from your calendar",
      ]),
    );
    for (const t of titles) expect(screen.getByRole("heading", { name: t })).toBeTruthy();
    expect(text()).toMatch(/says hello in the chat/);
    expect(text()).toMatch(/Turn on spoken answers/);
    expect(text()).toMatch(/Can I search the web for this\?/);
    for (const c of SEARCH_CHOICES) expect(screen.getAllByText(c).length).toBeGreaterThan(0);
  });

  it("shows a doc being drafted and a whiteboard", () => {
    render(<Features />);
    expect(screen.getByLabelText("Example doc being drafted").textContent).toMatch(/drafting/);
    expect(screen.getByLabelText("Example whiteboard")).toBeTruthy();
  });
});

describe("permissions", () => {
  it("keeps the five levels, asking by default, and explains how Lumi joins", () => {
    render(<Permissions />);
    expect(LEVELS.map((l) => l.id)).toEqual(["ask", "auto", "calendar", "quiet", "never"]);
    expect(LEVELS.find((l) => l.tag === "Default")?.id).toBe("ask");
    expect(screen.getByRole("heading", { name: "How Lumi joins" })).toBeTruthy();
    expect(text()).toMatch(/Automatic by default: as a visible participant/);
    expect(JOIN_WAYS.map((w) => [w.app, w.how])).toEqual([
      ["Google Meet", "Joins as a participant"],
      ["Microsoft Teams", "Joins as a participant"],
      ["Zoom", "Joins as a participant"],
      ["Other apps", "Listens on your computer"],
    ]);
  });
});

describe("privacy", () => {
  it("says what is kept, when Lumi asks and how it treats guests", () => {
    render(<Privacy />);
    const titles = POINTS.map((p) => p.title);
    expect(titles).toEqual(expect.arrayContaining(["The words, never the audio", "It asks before it searches", "Careful with outside guests"]));
    expect(text()).toMatch(/The audio itself is never saved/);
    expect(text()).toMatch(/Set web search to Never/);
  });
});

describe("how it works and FAQ", () => {
  it("describes joining as a participant and the recap", () => {
    render(<HowItWorks />);
    expect(text()).toMatch(/joins as a participant named Lumi and says hello in the chat/);
    expect(text()).toMatch(/sign in with Google, GitHub, Microsoft or Claude/);
    expect(text()).toMatch(/shares a recap before the call ends/);
  });

  it("answers the new questions", () => {
    render(<FAQ />);
    for (const q of ["Does Lumi talk in the meeting?", "What happens when people from outside my company join?", "Can I find something from a meeting last week?"]) {
      expect(screen.getByRole("button", { name: q })).toBeTruthy();
    }
  });
});

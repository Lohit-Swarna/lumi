import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnswerText } from "../components/Answer";
import { TooltipProvider } from "../components/ui/tooltip";
import { citedIndexes, parseAnswer } from "../lib/citations";
import type { Source } from "../lib/types";

const sources: Source[] = [
  { index: 1, title: "Paris - Wikipedia", url: "https://en.wikipedia.org/wiki/Paris", domain: "en.wikipedia.org", snippet: "" },
  { index: 2, title: "France", url: "https://example.org/france", domain: "example.org", snippet: "" },
];
const ANSWER = "Paris is the capital of France [1]. It has about 2.1 million residents [1][2]. My take: it is worth a visit in spring. Bring an umbrella.";

describe("parseAnswer", () => {
  it("classifies cited sentences as facts and 'My take:' sentences as interpretation", () => {
    const [p] = parseAnswer(ANSWER);
    expect(p.map((s) => s.kind)).toEqual(["fact", "fact", "take", "take"]);
    expect(p[1].citations).toEqual([1, 2]);
  });

  it("moves trailing punctuation in front of the markers and strips the prefix", () => {
    const [p] = parseAnswer(ANSWER);
    expect(p[0].parts).toEqual([{ type: "text", text: "Paris is the capital of France." }, { type: "cite", index: 1 }]);
    const take = p[2].parts[0];
    expect(take.type === "text" && take.text.startsWith("It is worth")).toBe(true);
  });

  it("ends an interpretation run at the next cited sentence and handles [1, 2] lists", () => {
    const [p] = parseAnswer("My take: probably yes. The docs say so [1, 2]. Thanks!");
    expect(p.map((s) => s.kind)).toEqual(["take", "fact", "plain"]);
    expect(p[1].citations).toEqual([1, 2]);
    expect(citedIndexes("a [2] b [1, 2] c [3]")).toEqual([2, 1, 3]);
  });
});

describe("<AnswerText>", () => {
  it("renders numbered citation links and a separate 'My take' block", () => {
    render(<TooltipProvider><AnswerText answer={ANSWER} sources={sources} /></TooltipProvider>);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["1", "1", "2"]);
    expect(links[0]).toHaveAttribute("href", "https://en.wikipedia.org/wiki/Paris");
    expect(links[2]).toHaveAccessibleName("Source 2: France");
    const take = screen.getByTestId("my-take");
    expect(take).toHaveTextContent("My take");
    expect(take).toHaveTextContent("It is worth a visit in spring.");
    expect(take).not.toHaveTextContent("capital");
    const facts = document.querySelectorAll('[data-kind="fact"]');
    expect(facts).toHaveLength(2);
    expect(facts[0]).toHaveTextContent("Paris is the capital of France.");
  });
});

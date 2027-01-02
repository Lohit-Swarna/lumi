import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { KeyboardShortcuts } from "../components/layout/Shortcuts";

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <MemoryRouter initialEntries={["/"]}>
      <input aria-label="Notes box" />
      <KeyboardShortcuts open={open} onOpenChange={setOpen} />
      <Where />
    </MemoryRouter>
  );
}

describe("keyboard shortcuts", () => {
  it("opens the shortcut sheet with ?", async () => {
    render(<Harness />);
    fireEvent.keyDown(window, { key: "?" });
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("goes to a page with g then a letter", () => {
    render(<Harness />);
    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "m" });
    expect(screen.getByTestId("where")).toHaveTextContent("/meetings");
  });

  it("leaves keys alone while you type", () => {
    render(<Harness />);
    const box = screen.getByLabelText("Notes box");
    fireEvent.keyDown(box, { key: "g" });
    fireEvent.keyDown(box, { key: "m" });
    expect(screen.getByTestId("where").textContent).toBe("/");
  });
});

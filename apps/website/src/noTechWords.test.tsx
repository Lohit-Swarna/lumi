/**
 * The marketing site must not name the technology behind Lumi (see packages/ui/brand.md, "Not to say in
 * marketing"). This test fails if any of the words below shows up in the rendered page (text and
 * accessible labels) or anywhere in the site's own source strings, index.html and public files.
 * Platform names such as Chrome, Google Meet, Microsoft Teams, Zoom, macOS, Windows and Linux are fine.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "./App";
import { FAQ } from "./sections/FAQ";
import DemoApp from "./demo/DemoApp";
import { PRESET_LIST } from "./demo/script";

/** Engines, models, libraries and infrastructure behind the product. Never on the site, in any form. */
const PRODUCT_TECH = [
  "ollama",
  "whisper",
  "qwen",
  "piper",
  "searxng",
  "searx",
  "playwright",
  "puppeteer",
  "selenium",
  "chromium",
  "fastapi",
  "uvicorn",
  "postgresql",
  "postgres",
  "pgvector",
  "sqlite",
  "redis",
  "tauri",
  "electron",
  "python",
  "docker",
  "docker-compose",
  "kubernetes",
  "llama",
  "llamacpp",
  "llama.cpp",
  "gguf",
  "silero",
  "onnx",
  "pytorch",
  "cuda",
  "hugging face",
  "huggingface",
  "duckduckgo",
  "websocket",
  "llm",
  "rust",
  "git clone",
  "pip install",
  "npm",
  "node.js",
  "localhost",
  "self-hosted",
  "apache-2.0",
  "apache license",
  "mit license",
];

/** The site's own build tools. Fine in import statements, never in visible text. */
const WEB_STACK = ["react", "vite", "tailwind", "typescript", "radix", "lucide", "fontsource", "framer"];

function escape(word: string) {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
const pattern = (words: string[]) => new RegExp(`(?<![a-z0-9])(${words.map(escape).join("|")})(?![a-z])`, "gi"); // "Qwen3" counts as "qwen"
const PRODUCT_RE = pattern(PRODUCT_TECH);
const ALL_RE = pattern([...PRODUCT_TECH, ...WEB_STACK]);

function findings(text: string, re: RegExp): string[] {
  return [...text.matchAll(re)].map((m) => m[0]);
}

/** All visible text plus the labels assistive technology reads out. */
function pageText(root: HTMLElement = document.body): string {
  const attrs = [...root.querySelectorAll("*")].flatMap((el) =>
    ["aria-label", "title", "alt", "placeholder", "aria-description"].map((a) => el.getAttribute(a) ?? ""),
  );
  return [root.textContent ?? "", ...attrs].join("\n");
}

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
  Element.prototype.scrollTo ??= function () {};
  Element.prototype.scrollBy ??= function () {};
});

afterEach(cleanup);

describe("no technology names on the website", () => {
  it("the rendered pages never name the technology behind Lumi", async () => {
    for (const page of ["home", "privacy", "download", "help"] as const) {
      render(<App page={page} />);
      const text = pageText();
      expect(text).toMatch(/Lumi/);
      expect(findings(text, ALL_RE), page).toEqual([]);
      cleanup();
    }
    render(<App page="use-cases" />);
    // the demo is loaded lazily; wait for it
    await screen.findByRole("button", { name: "Play the simulated call" }, { timeout: 8000 });
    const text = pageText();
    expect(text).toMatch(/Hey, can I join in\?/);
    expect(findings(text, ALL_RE)).toEqual([]);
  }, 15000);

  it("every FAQ answer is plain too (answers are only in the page once opened)", () => {
    render(<FAQ />);
    const texts: string[] = [];
    for (const trigger of screen.getAllByRole("button")) {
      fireEvent.click(trigger);
      texts.push(pageText());
    }
    expect(texts.length).toBeGreaterThanOrEqual(10);
    expect(texts.join("\n")).toMatch(/Google or GitHub/);
    expect(findings(texts.join("\n"), ALL_RE)).toEqual([]);
  });

  it("the demo never names it either, for every question and every tab", async () => {
    for (const preset of PRESET_LIST) {
      render(<DemoApp />);
      fireEvent.click(screen.getByRole("button", { name: preset.label }));
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "Skip to the end" }));
      });
      for (const lang of ["Español", "हिन्दी"]) fireEvent.click(screen.getByRole("button", { name: lang }));
      const texts: string[] = [pageText()];
      for (const tab of ["Look-up", "Answer", "Doc", "Notes"]) {
        const trigger = screen.getByRole("tab", { name: new RegExp(tab) });
        fireEvent.mouseDown(trigger);
        fireEvent.click(trigger);
        texts.push(pageText());
      }
      expect(findings(texts.join("\n"), ALL_RE)).toEqual([]);
      cleanup();
    }
  });

  it("the site's source strings, index.html and public files never name it", () => {
    const root = join(__dirname, "..");
    const files: string[] = [join(root, "index.html")];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|css|html|js|svg|json)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
      }
    };
    walk(join(root, "src"));
    walk(join(root, "public"));
    expect(files.length).toBeGreaterThan(20);

    const problems: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8")
        .split("\n")
        // module specifiers name the site's own build libraries; that is code, not copy
        .filter((line) => !/^\s*(import|export)\b.*\bfrom\s+["']/.test(line) && !/^\s*import\s+["']/.test(line))
        .join("\n");
      const hits = findings(source, PRODUCT_RE);
      if (hits.length) problems.push(`${relative(root, file)}: ${[...new Set(hits)].join(", ")}`);
    }
    expect(problems).toEqual([]);
  });

  it("the detector itself works", () => {
    expect(findings("Powered by Whisper and Qwen3 on OLLAMA, in Docker.", PRODUCT_RE)).toHaveLength(4);
    expect(findings("Built with React and Tailwind", ALL_RE)).toEqual(["React", "Tailwind"]);
    // platform names are allowed
    expect(findings("Chrome, Google Meet, Microsoft Teams, Zoom, macOS, Windows, Linux. Trust it.", ALL_RE)).toEqual([]);
  });
});

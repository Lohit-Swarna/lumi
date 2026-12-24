// @vitest-environment jsdom
/**
 * People never see technical words in the extension (contract v4, "Extension UI words"): this renders the
 * options page, the popup and the side panel in every state that has its own wording and scans the visible
 * text and the labels screen readers read out. A second check scans every sentence-like string in the
 * extension's source, so messages that only show up on errors are covered too.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Options } from "../../src/options/Options";
import { Popup } from "../../src/popup/Popup";
import { SidePanel } from "../../src/sidepanel/SidePanel";
import { emptyFeed, type Feed } from "../../src/shared/feed";
import { IDLE_SESSION, type SessionState } from "../../src/shared/state";
import { techWordsIn } from "../../src/shared/words";
import type { PairState } from "../../src/shared/pairing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MEET_TAB = { id: 7, windowId: 1, url: "https://meet.google.com/abc-defg-hij", title: "Meet - Weekly sync", active: true };
const PAIRED: PairState = {
  status: "paired",
  engineUrl: "http://127.0.0.1:51234",
  token: "secret-ext-key",
  account: { name: "Priya Shah", email: "priya@acme.com", picture: "" },
  appVersion: "4.0.0",
  checkedAt: 1,
};

type Store = Record<string, unknown>;

function installChrome(local: Store, session: Store) {
  const listeners = new Set<(c: Record<string, chrome.storage.StorageChange>, area: string) => void>();
  const area = (data: Store, name: string) => ({
    get: async (keys?: string | string[] | null) => {
      if (keys == null) return structuredClone(data);
      const out: Store = {};
      for (const k of ([] as string[]).concat(keys)) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    set: async (items: Store) => {
      const changes: Record<string, chrome.storage.StorageChange> = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data[k], newValue: v };
        data[k] = v;
      }
      for (const l of listeners) l(changes, name);
    },
  });
  const ev = () => ({ addListener: () => undefined, removeListener: () => undefined });
  (globalThis as { chrome?: unknown }).chrome = {
    runtime: {
      id: "test",
      getURL: (p: string) => `/${p}`,
      // the worker answers pairing requests with what is stored; nothing else is needed for rendering
      sendMessage: vi.fn(async () => ({ ok: true })),
      openOptionsPage: vi.fn(),
      lastError: undefined,
    },
    storage: {
      local: area(local, "local"),
      session: area(session, "session"),
      onChanged: { addListener: (f: never) => listeners.add(f), removeListener: (f: never) => listeners.delete(f) },
    },
    tabs: { query: async () => [MEET_TAB], get: async () => MEET_TAB, create: vi.fn(), onActivated: ev(), onUpdated: ev() },
    permissions: { contains: async () => true, request: async () => true },
    sidePanel: { open: async () => undefined },
    scripting: { executeScript: async () => [] },
  };
}

beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }) as unknown as MediaQueryList) as typeof window.matchMedia;
  Element.prototype.scrollTo ??= function () {};
  // team checks are made with fetch: answer like a Lumi that is up and needs no code
  globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
    const path = new URL(String(url)).pathname;
    const body = path === "/api/auth/status" ? { auth_required: false, password_login: false } : { ok: true, version: "4.0.0" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

/** Visible text plus every label assistive technology reads. */
function shownText(el: HTMLElement): string {
  const attrs = [...el.querySelectorAll("*")].flatMap((n) => ["aria-label", "title", "alt", "placeholder"].map((a) => n.getAttribute(a) ?? ""));
  const values = [...el.querySelectorAll("input, textarea")].map((n) => (n as HTMLInputElement).placeholder);
  return [el.textContent ?? "", ...attrs, ...values].join("\n");
}

async function render(node: React.ReactNode, local: Store, session: Store = {}): Promise<string> {
  installChrome(local, session);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(node);
  });
  // let storage reads and effects settle
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
  return shownText(host);
}

function liveSession(patch: Partial<SessionState> = {}): SessionState {
  return { ...IDLE_SESSION, status: "live", tabId: 7, meetingId: "m1", meetingCode: "abc-defg-hij", title: "Weekly sync", botName: "Lumi", startedAt: Date.now() - 60_000, conn: "open", ...patch };
}

function richFeed(): Feed {
  const now = Date.now();
  return {
    ...emptyFeed("m1"),
    segments: [
      { id: 1, speaker: "Priya", source: "audio", text: "Let's look at the numbers.", offset_s: 3 },
      { id: 2, speaker: "Screen", source: "screen", text: "A slide titled Q3 revenue with a bar chart.", offset_s: 9 },
    ],
    order: ["s:1", "s:2"],
    activity: [
      { id: "a1", agent: "research", action: "reading 3 pages", status: "ok" },
      { id: "a2", agent: "listening", action: "websocket reconnect to server", status: "ok" },
    ],
    approvals: [{ id: "ap1", tool: "create_doc", question: "draft the offsite agenda", asker: "Sam", at: now }],
    notices: [
      { kind: "muted_by_host", text: "The host muted Lumi. It will answer in the chat instead.", tone: "info", at: now },
      { kind: "platform_changed", text: "Google Meet changed how it looks. Some of Lumi's features may not work until Lumi updates.", tone: "warn", at: now },
    ],
    screen: { text: "A slide titled Q3 revenue with a bar chart.", at: now },
  };
}

const CASES: { name: string; local: Store; session?: Store }[] = [
  { name: "paired and idle", local: { settings: { theme: "dark" }, pairing: PAIRED } },
  { name: "Lumi not installed", local: { pairing: { ...PAIRED, status: "missing", engineUrl: "", token: "" } } },
  { name: "Lumi closed", local: { pairing: { ...PAIRED, status: "closed", engineUrl: "", token: "" } } },
  { name: "Lumi starting", local: { pairing: { ...PAIRED, status: "starting", engineUrl: "", token: "" } } },
  { name: "team address", local: { settings: { backendUrl: "https://lumi.acme.example", apiToken: "c0de" }, pairing: PAIRED } },
  ...(["auth", "backend_down", "capture", "not_found", "other"] as const).map((kind) => ({
    name: `error ${kind}`,
    local: { pairing: PAIRED },
    session: { session: { ...IDLE_SESSION, status: "error", tabId: 7, meetingId: "m1", error: { kind, message: "Lumi couldn't do that just now." } } },
  })),
  { name: "live", local: { pairing: PAIRED }, session: { session: liveSession(), feed: richFeed() } },
  { name: "live, Lumi not answering", local: { pairing: PAIRED }, session: { session: liveSession({ conn: "reconnecting", backendDown: true }), feed: richFeed() } },
  { name: "live on a team's Lumi, not answering", local: { settings: { backendUrl: "https://lumi.acme.example" }, pairing: PAIRED }, session: { session: liveSession({ conn: "reconnecting", backendDown: true }), feed: richFeed() } },
  { name: "ended", local: { pairing: PAIRED }, session: { session: { ...liveSession(), status: "ended", endedAt: Date.now() }, feed: { ...richFeed(), summary: { title: "Weekly sync", overview: "We agreed on the plan.", decisions: ["Ship on Friday"], action_items: [{ owner: "Sam", task: "Send the deck" }] } } } },
  {
    name: "asking to join",
    local: { pairing: PAIRED },
    session: { joinPrompts: { 7: { tabId: 7, detectionId: "d1", decision: "ask", meetingCode: "abc-defg-hij", title: "Weekly sync", reason: "Your default: always ask", createdAt: Date.now(), expiresAt: Date.now() + 40_000 } } },
  },
];

describe("no technical words in the extension's pages", () => {
  for (const c of CASES) {
    it(`side panel and popup: ${c.name}`, async () => {
      const panel = await render(<SidePanel />, structuredClone(c.local), structuredClone(c.session ?? {}));
      expect(panel).toMatch(/Lumi/);
      expect(techWordsIn(panel)).toEqual([]);
      act(() => root?.unmount());
      const popup = await render(<Popup />, structuredClone(c.local), structuredClone(c.session ?? {}));
      expect(techWordsIn(popup)).toEqual([]);
    });
  }

  it("shows the plain connection states", async () => {
    expect(await render(<Popup />, { pairing: PAIRED })).toMatch(/Connected to Lumi[\s\S]*Signed in as Priya Shah/);
    act(() => root?.unmount());
    const missing = await render(<SidePanel />, { pairing: { ...PAIRED, status: "missing", token: "", engineUrl: "" } });
    expect(missing).toMatch(/Open Lumi on this computer/);
    expect(missing).toMatch(/Get Lumi/);
    act(() => root?.unmount());
    expect(await render(<Popup />, { pairing: { ...PAIRED, status: "starting", token: "", engineUrl: "" } })).toMatch(/Lumi is starting\u2026/);
  });

  it("live side panel shows notices, the screen description and the doc approval", async () => {
    const text = await render(<SidePanel />, { pairing: PAIRED }, { session: liveSession(), feed: richFeed() });
    expect(text).toMatch(/The host muted Lumi/);
    expect(text).toMatch(/On the screen/);
    expect(text).toMatch(/Can I start a doc for this\?/);
    expect(text).toMatch(/Describe the screen/);
    expect(text).not.toMatch(/websocket reconnect/i); // technical activity lines are left out
  });

  for (const team of [false, true]) {
    it(`options page${team ? " with the For IT teams section open" : ""}`, async () => {
      const local: Store = { pairing: PAIRED, settings: team ? { backendUrl: "https://lumi.acme.example", apiToken: "c0de" } : {} };
      const text = await render(<Options />, local);
      expect(text).toMatch(/For IT teams/);
      if (team) {
        expect(text).toMatch(/Team address/);
        expect(text).toMatch(/Access code/);
        // the check button reports in plain words too
        const check = [...host!.querySelectorAll("button")].find((b) => b.textContent === "Check");
        await act(async () => check!.click());
        for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
        expect(host!.textContent).toMatch(/Answering/);
      } else {
        expect(text).toMatch(/Signed in as Priya Shah/);
      }
      expect(techWordsIn(shownText(host!))).toEqual([]);
    });
  }
});

describe("no technical words in the extension's messages", () => {
  /** Strings in the source that read like sentences (two or more words with a letter), comments removed. */
  function sentences(src: string): string[] {
    const out: string[] = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1];
      if (c === "/" && n === "/") {
        i = src.indexOf("\n", i);
        if (i < 0) break;
        continue;
      }
      if (c === "/" && n === "*") {
        i = src.indexOf("*/", i + 2) + 2;
        if (i < 2) break;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        let j = i + 1;
        let s = "";
        while (j < src.length && src[j] !== c) {
          if (src[j] === "\\") {
            s += src[j + 1];
            j += 2;
            continue;
          }
          s += src[j];
          j++;
        }
        if (/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(s)) out.push(s);
        i = j + 1;
        continue;
      }
      i++;
    }
    return out;
  }

  it("covers every page, the worker and the shared messages", () => {
    const root = resolve(__dirname, "../../src");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name)) files.push(p);
      }
    };
    walk(root);
    // Meet's own page labels the content script looks for; the word list itself
    const skip = new Set(["content/meetSelectors.ts", "shared/words.ts"]);
    const problems: string[] = [];
    for (const f of files) {
      const rel = relative(root, f);
      if (skip.has(rel)) continue;
      for (const s of sentences(readFileSync(f, "utf8"))) {
        // class lists are not text
        if (/(^|\s)(flex|grid|inline-flex|text-\[|px-|py-|rounded|border|items-center|h-\d|w-\d)/.test(s)) continue;
        const hits = techWordsIn(s);
        if (hits.length) problems.push(`${rel}: "${s.slice(0, 90)}" (${hits.join(", ")})`);
      }
    }
    expect(files.length).toBeGreaterThan(30);
    expect(problems).toEqual([]);
  });
});

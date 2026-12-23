// DOM reading and writing for Google Meet. Pure functions over a Document so they can be unit-tested
// against fixture HTML (jsdom) and reused by the content script.

import * as S from "./meetSelectors";
import { meetingCodeFromUrl } from "../shared/state";

export function textOf(el: Element | null | undefined): string {
  if (!el) return "";
  const h = el as HTMLElement;
  return ((typeof h.innerText === "string" && h.innerText) || el.textContent || "").replace(/\s+/g, " ").trim();
}

/** Visible in the layout (Chrome: checkVisibility; jsdom/older: computed style of the ancestor chain). */
export function isVisible(el: Element): boolean {
  const anyEl = el as Element & { checkVisibility?: (o?: object) => boolean };
  const view = el.ownerDocument.defaultView;
  // jsdom has no layout; checkVisibility there would always be false, so only trust it with real layout.
  if (typeof anyEl.checkVisibility === "function" && !isJsdom(view)) {
    return anyEl.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
  }
  let cur: Element | null = el;
  while (cur) {
    if ((cur as HTMLElement).hidden) return false;
    const st = view?.getComputedStyle(cur);
    if (st && (st.display === "none" || st.visibility === "hidden")) return false;
    cur = cur.parentElement;
  }
  return true;
}

function isJsdom(view: (Window & typeof globalThis) | null): boolean {
  return !!view && /jsdom/i.test(view.navigator?.userAgent ?? "");
}

export function queryFirst(root: ParentNode, selectors: readonly string[], visibleOnly = true): Element | null {
  for (const sel of selectors) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = root.querySelectorAll(sel);
    } catch {
      continue; // selector unsupported in this engine
    }
    for (const n of Array.from(nodes)) if (!visibleOnly || isVisible(n)) return n;
  }
  return null;
}

// ------------------------------------------------------------------ call state

export interface CallInfo {
  url: string;
  meetingCode: string | null;
  inCall: boolean;
  title: string;
  participants: string[];
  participantCount: number | null;
  chatOpen: boolean;
}

export function readTitle(doc: Document, code: string | null): string {
  const el = queryFirst(doc, S.MEETING_TITLE, false);
  const fromAttr = el?.getAttribute("data-meeting-title");
  let title = (fromAttr || textOf(el)).trim();
  if (!title) {
    // "Meet - Weekly sync" / "Meet – abc-defg-hij" / "Weekly sync - Google Meet"
    const t = doc.title.trim();
    title = t.replace(/^(Google\s+)?Meet\s*[-–—:]\s*/i, "").replace(/\s*[-–—]\s*Google Meet$/i, "").trim();
    if (/^(google\s+)?meet$/i.test(title)) title = "";
  }
  if (code && title.toLowerCase() === code.toLowerCase()) return "";
  return title.slice(0, 200);
}

export function readParticipants(doc: Document): string[] {
  const names = new Set<string>();
  for (const sel of S.PARTICIPANT_ITEM) {
    let items: Element[] = [];
    try {
      items = Array.from(doc.querySelectorAll(sel));
    } catch {
      continue;
    }
    for (const item of items) {
      const self = item.getAttribute("data-self-name");
      const nameEl = queryFirst(item, S.PARTICIPANT_NAME, false);
      const name = (self || textOf(nameEl)).trim();
      if (name && name.length <= 80) names.add(name);
    }
    if (names.size) break;
  }
  return [...names].slice(0, 100);
}

export function readParticipantCount(doc: Document): number | null {
  for (const sel of S.PARTICIPANT_COUNT) {
    let els: Element[] = [];
    try {
      els = Array.from(doc.querySelectorAll(sel));
    } catch {
      continue;
    }
    for (const el of els) {
      const attr = el.getAttribute("data-participant-count");
      if (attr && /^\d+$/.test(attr)) return parseInt(attr, 10);
      const m = `${textOf(el)} ${el.getAttribute("aria-label") ?? ""}`.match(/\b(\d{1,4})\b/);
      if (m) return parseInt(m[1], 10);
    }
  }
  return null;
}

export function detectCall(doc: Document, url: string): CallInfo {
  const meetingCode = meetingCodeFromUrl(url);
  const inCall = !!meetingCode && !!queryFirst(doc, S.LEAVE_BUTTON);
  return {
    url,
    meetingCode,
    inCall,
    title: inCall ? readTitle(doc, meetingCode) : "",
    participants: inCall ? readParticipants(doc) : [],
    participantCount: inCall ? readParticipantCount(doc) : null,
    chatOpen: !!queryFirst(doc, S.CHAT_INPUT),
  };
}

// ------------------------------------------------------------------ chat reading

export interface ChatMessage {
  id: string;
  sender: string;
  text: string;
  self: boolean;
}

function senderFor(node: Element, bodyText: string): string {
  const attr = node.getAttribute(S.CHAT_SENDER_ATTR);
  if (attr) return attr.trim();
  let cur: Element | null = node;
  for (let depth = 0; cur && depth < 6; depth++) {
    const attrHere = cur.getAttribute(S.CHAT_SENDER_ATTR);
    if (attrHere) return attrHere.trim();
    for (const sel of S.CHAT_SENDER) {
      let s: Element | null = null;
      try {
        s = cur.querySelector(sel);
      } catch {
        continue;
      }
      const t = textOf(s);
      // the header must not be inside a *different* message element
      const owner = s?.closest(S.CHAT_MESSAGE);
      if (t && t !== bodyText && (!owner || owner === node)) return t;
    }
    cur = cur.parentElement;
  }
  return "";
}

/**
 * Return chat messages not seen before (tracked in `seen`). Messages by the local user ("You") are
 * returned with self = true so the caller can skip them.
 */
export function scanChat(doc: Document, seen: WeakSet<Element> | Set<Element>): ChatMessage[] {
  const out: ChatMessage[] = [];
  let nodes: Element[] = [];
  try {
    nodes = Array.from(doc.querySelectorAll(S.CHAT_MESSAGE));
  } catch {
    return out;
  }
  for (const node of nodes) {
    if (seen.has(node)) continue;
    const body = queryFirst(node, S.CHAT_BODY, false);
    let text = textOf(body || node);
    if (!text) continue; // still rendering: try again on the next mutation
    seen.add(node);
    const sender = senderFor(node, text);
    if (sender && text.startsWith(sender + " ")) text = text.slice(sender.length).trim();
    out.push({
      id: node.getAttribute("data-message-id") || "",
      sender: sender || "Participant",
      text,
      self: S.SELF_SENDER_NAMES.includes(sender),
    });
  }
  return out;
}

/** Mark every current message as seen (used when a session starts, so history is not re-sent). */
export function markAllSeen(doc: Document, seen: WeakSet<Element> | Set<Element>): number {
  let n = 0;
  doc.querySelectorAll(S.CHAT_MESSAGE).forEach((node) => {
    if (!seen.has(node) && textOf(node)) {
      seen.add(node);
      n++;
    }
  });
  return n;
}

// ------------------------------------------------------------------ chat writing

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => T | null, timeoutMs: number, stepMs = 100): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() >= end) return null;
    await sleep(stepMs);
  }
}

export async function openChat(doc: Document, timeoutMs = 4000): Promise<Element | null> {
  const existing = queryFirst(doc, S.CHAT_INPUT);
  if (existing) return existing;
  const toggle = queryFirst(doc, S.CHAT_TOGGLE) as HTMLElement | null;
  toggle?.click();
  return waitFor(() => queryFirst(doc, S.CHAT_INPUT), timeoutMs);
}

function currentValue(el: Element): string {
  if (el instanceof el.ownerDocument.defaultView!.HTMLTextAreaElement || el instanceof el.ownerDocument.defaultView!.HTMLInputElement) {
    return (el as HTMLTextAreaElement).value;
  }
  return el.textContent ?? "";
}

function setValue(el: Element, text: string): void {
  const doc = el.ownerDocument;
  const win = doc.defaultView!;
  (el as HTMLElement).focus();
  // execCommand("insertText") goes through the browser's editing pipeline, which frameworks observe
  // like real typing; fall back to the native value setter plus an input event.
  let inserted = false;
  try {
    if (el instanceof win.HTMLTextAreaElement || el instanceof win.HTMLInputElement) el.select();
    else {
      const range = doc.createRange();
      range.selectNodeContents(el);
      const sel = win.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    inserted = typeof doc.execCommand === "function" && doc.execCommand("insertText", false, text);
  } catch {
    inserted = false;
  }
  if (inserted && currentValue(el) === text) return;
  if (el instanceof win.HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")?.set;
    setter ? setter.call(el, text) : ((el as HTMLTextAreaElement).value = text);
  } else if (el instanceof win.HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set;
    setter ? setter.call(el, text) : ((el as HTMLInputElement).value = text);
  } else {
    el.textContent = text;
  }
  el.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}

function pressEnter(el: Element): void {
  const win = el.ownerDocument.defaultView!;
  const init: KeyboardEventInit = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true } as KeyboardEventInit;
  el.dispatchEvent(new win.KeyboardEvent("keydown", init));
  el.dispatchEvent(new win.KeyboardEvent("keypress", init));
  el.dispatchEvent(new win.KeyboardEvent("keyup", init));
}

export interface TypeResult {
  ok: boolean;
  error?: string;
}

/** Open the chat panel if needed, type `text` into the composer and send it with Enter. */
export async function typeIntoChat(doc: Document, text: string, opts: { openTimeoutMs?: number } = {}): Promise<TypeResult> {
  const input = await openChat(doc, opts.openTimeoutMs ?? 4000);
  if (!input) return { ok: false, error: "The Meet chat panel could not be opened" };
  setValue(input, text);
  if (currentValue(input).trim() !== text.trim()) return { ok: false, error: "Could not type into the Meet chat box" };
  pressEnter(input);
  const cleared = await waitFor(() => (currentValue(input).trim() === "" ? true : null), 600, 50);
  if (cleared) return { ok: true };
  const send = queryFirst(doc, S.CHAT_SEND_BUTTON) as HTMLButtonElement | null;
  if (send && !send.disabled) {
    send.click();
    const ok = await waitFor(() => (currentValue(input).trim() === "" ? true : null), 1000, 50);
    if (ok) return { ok: true };
  }
  return { ok: false, error: "Meet did not accept the message (the chat may be disabled for participants)" };
}

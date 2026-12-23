// Content script for https://meet.google.com/* (isolated world).
// - Detects when the user is in a call and reports it (title, participants) to the service worker.
// - While a MeetMind session runs in this tab: shows the recording pill, forwards chat messages written
//   by others, and types assistant replies into the chat ONLY when the backend sends `send_chat`
//   (policy "auto" or after the user approved a suggestion).
// - Relays "speak into the call" audio to the MAIN-world microphone hook when that experimental option
//   was enabled before joining.

import { detectCall, markAllSeen, scanChat, typeIntoChat, type CallInfo } from "./meetDom";
import { RecordingPill } from "./pill";
import { PAGE_CHANNEL, isFor, type PageBridgeMessage, type Reply, type ToContent, type ToWorker } from "../shared/messages";

declare global {
  interface Window {
    __meetmindContent?: boolean;
  }
}

(() => {
  if (window.__meetmindContent) return;
  window.__meetmindContent = true;

  const seen = new WeakSet<Element>();
  const pill = new RecordingPill(document);
  let sessionActive = false;
  let hookActive = false;
  let speakIntoCall = false;
  let lastReported = "";
  let lastParticipants = "";
  let dead = false;
  /** Texts we typed recently: never forward them back as new chat. */
  const recentlySent: { text: string; at: number }[] = [];
  let chatQueue: Promise<void> = Promise.resolve();

  function alive(): boolean {
    if (dead) return false;
    try {
      if (chrome.runtime?.id) return true;
    } catch {
      /* context invalidated */
    }
    dead = true;
    observer.disconnect();
    clearInterval(poll);
    pill.hide();
    return false;
  }

  function send(msg: ToWorker): Promise<Reply | undefined> {
    if (!alive()) return Promise.resolve(undefined);
    try {
      return (chrome.runtime.sendMessage(msg) as Promise<Reply>).catch(() => undefined);
    } catch {
      return Promise.resolve(undefined);
    }
  }

  function report(force = false): CallInfo {
    const info = detectCall(document, location.href);
    const payload = { ...info, hookActive };
    const key = JSON.stringify(payload);
    if (force || key !== lastReported) {
      lastReported = key;
      void send({ target: "sw", kind: "meet/state", state: payload }).then((reply) => {
        if (reply && typeof reply.sessionActive === "boolean") {
          setSession(reply.sessionActive, String(reply.botName ?? ""), !!reply.speakIntoCall);
        }
      });
    }
    return info;
  }

  function setSession(active: boolean, _botName: string, warnSpeak: boolean): void {
    speakIntoCall = warnSpeak;
    if (active && !sessionActive) {
      // Do not replay the chat history of the call: only messages that arrive from now on.
      markAllSeen(document, seen);
      lastParticipants = "";
    }
    sessionActive = active;
    if (active) {
      pill.show({ onStop: () => void send({ target: "sw", kind: "pill/stop" }), warnSpeakIntoCall: speakIntoCall && hookActive });
    } else {
      pill.hide();
    }
  }

  function wasSentByUs(text: string): boolean {
    const now = Date.now();
    while (recentlySent.length && now - recentlySent[0].at > 120_000) recentlySent.shift();
    const norm = text.replace(/\s+/g, " ").trim();
    return recentlySent.some((r) => r.text === norm);
  }

  function scan(): void {
    if (!alive()) return;
    const info = report();
    if (!sessionActive) return;
    pill.ensureAttached();
    for (const msg of scanChat(document, seen)) {
      if (msg.self || wasSentByUs(msg.text)) continue;
      void send({ target: "sw", kind: "meet/chat", sender: msg.sender, text: msg.text });
    }
    const names = info.participants.join("\n");
    if (names && names !== lastParticipants) {
      lastParticipants = names;
      void send({ target: "sw", kind: "meet/participants", names: info.participants });
    }
  }

  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      scan();
    }, 300);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  const poll = setInterval(scan, 3000);
  window.addEventListener("pagehide", () => {
    // tab navigating away / closing: report so the worker can stop the session
    void send({ target: "sw", kind: "meet/state", state: { ...detectCall(document, location.href), inCall: false, hookActive } });
  });

  // MAIN-world hook status (only present when "Speak into the call" was enabled before the page loaded)
  window.addEventListener("message", (ev: MessageEvent) => {
    if (ev.source !== window) return;
    const data = ev.data as PageBridgeMessage | undefined;
    if (!data || data.channel !== PAGE_CHANNEL || data.from !== "main") return;
    if (data.kind === "hook") {
      hookActive = data.active && data.wrapped > 0;
      if (sessionActive) pill.setWarning(speakIntoCall && hookActive);
      report(true);
    }
  });
  window.postMessage({ channel: PAGE_CHANNEL, from: "isolated", kind: "hello" } satisfies PageBridgeMessage, location.origin);

  chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse) => {
    if (!isFor(raw, "content")) return;
    const msg = raw as ToContent;
    switch (msg.kind) {
      case "content/session":
        setSession(msg.active, msg.botName, speakIntoCall);
        sendResponse({ ok: true });
        return;
      case "content/getState":
        sendResponse({ ok: true, state: { ...detectCall(document, location.href), hookActive } });
        return;
      case "content/sendChat": {
        const text = msg.text;
        chatQueue = chatQueue.then(async () => {
          if (!sessionActive) {
            await send({ target: "sw", kind: "meet/chatSent", text, ok: false, error: "No active session" });
            return;
          }
          recentlySent.push({ text: text.replace(/\s+/g, " ").trim(), at: Date.now() });
          const res = await typeIntoChat(document, text);
          // our own message now in the list is marked seen by the next scan (sender "You")
          await send({ target: "sw", kind: "meet/chatSent", text, ok: res.ok, error: res.error });
        });
        sendResponse({ ok: true, queued: true });
        return;
      }
      case "content/speak":
        if (!hookActive) {
          sendResponse({ ok: false, error: "Speak into the call is not active in this tab (enable it before joining)" });
          return;
        }
        window.postMessage({ channel: PAGE_CHANNEL, from: "isolated", kind: "speak", wavB64: msg.wavB64 } satisfies PageBridgeMessage, location.origin);
        sendResponse({ ok: true });
        return;
    }
  });

  report(true);
})();

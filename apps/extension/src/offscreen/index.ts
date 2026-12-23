// Offscreen document (reason USER_MEDIA): owns the tab audio capture and the WebSocket to the backend.
// It outlives service worker restarts, so an active session keeps streaming while the worker sleeps.
// Only chrome.runtime is available here; all state persistence is done by the service worker.

import { AudioPipeline } from "./audio";
import { base64ToArrayBuffer } from "../audio/pcm";
import { getMeeting, BackendError } from "../shared/backend";
import { isFor, type OffscreenStartConfig, type OffscreenStatus, type ToOffscreen, type ToWorker } from "../shared/messages";
import { StreamClient, type ConnState, type ProbeResult, type WsLike } from "../shared/streamClient";

declare const __MEETMIND_TEST__: boolean;

let client: StreamClient | null = null;
let audio: AudioPipeline | null = null;
let config: OffscreenStartConfig | null = null;
let level = 0;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let gotSummary = false;

function toWorker(msg: ToWorker): void {
  chrome.runtime.sendMessage(msg).catch(() => undefined);
}

function reportConn(state?: ConnState, info = { attempt: 0 }): void {
  if (!client) return;
  toWorker({ target: "sw", kind: "offscreen/conn", state: state ?? client.connState, info, stats: { ...client.stats }, level });
}

async function probe(): Promise<ProbeResult> {
  if (!config) return "down";
  try {
    await getMeeting({ backendUrl: config.backendUrl, apiToken: config.apiToken }, config.meetingId);
    return "ok";
  } catch (e) {
    const kind = (e as BackendError).kind;
    if (kind === "auth") return "auth";
    if (kind === "not_found") return "not_found";
    return "down";
  }
}

async function start(cfg: OffscreenStartConfig): Promise<void> {
  await teardown();
  config = cfg;
  gotSummary = false;
  client = new StreamClient({
    url: cfg.wsUrl,
    factory: (url) => new WebSocket(url) as unknown as WsLike,
    probe,
    onEvent: (event) => {
      if (event.type === "summary") gotSummary = true;
      toWorker({ target: "sw", kind: "offscreen/event", event });
      if (client?.isStopping && (event.type === "summary" || (event.type === "status" && event.data.status === "ended" && gotSummary))) {
        // finished: give the server a moment to send anything else, then close
        setTimeout(() => void finish(), 500);
      }
    },
    onState: (state, info) => reportConn(state, info),
    onFatal: (fatal, message) => {
      toWorker({ target: "sw", kind: "offscreen/fatal", fatal, message });
      void teardown();
    },
  });
  client.start();
  audio = new AudioPipeline({
    streamId: cfg.streamId,
    includeMic: cfg.includeMic,
    workletUrl: chrome.runtime.getURL("pcm-worklet.js"),
    allowSynthetic: typeof __MEETMIND_TEST__ !== "undefined" && __MEETMIND_TEST__,
    onFrame: (pcm, lvl) => {
      level = lvl;
      client?.sendAudio(pcm);
    },
    onMicError: (message) => toWorker({ target: "sw", kind: "offscreen/audioError", message, mic: true }),
  });
  try {
    await audio.start();
  } catch (e) {
    const err = e as DOMException;
    const message =
      err?.name === "NotAllowedError" || err?.name === "AbortError"
        ? "Chrome did not allow capturing this tab's audio. Click the MeetMind toolbar icon in the Meet tab and press Start again."
        : `Audio capture failed: ${err?.message || String(e)}`;
    client.close();
    client = null;
    await audio.close();
    audio = null;
    throw new Error(message);
  }
  heartbeat = setInterval(() => reportConn(), 2000);
}

async function finish(): Promise<void> {
  await teardown();
  toWorker({ target: "sw", kind: "offscreen/closed" });
}

async function gracefulStop(): Promise<void> {
  if (!client) {
    await finish();
    return;
  }
  audio?.stopCapture();
  await new Promise((r) => setTimeout(r, 150)); // let the worklet flush the last partial frame
  client.requestStop();
  stopTimer = setTimeout(() => void finish(), 60_000); // no summary within a minute: give up waiting
}

async function teardown(): Promise<void> {
  if (heartbeat) clearInterval(heartbeat);
  if (stopTimer) clearTimeout(stopTimer);
  heartbeat = null;
  stopTimer = null;
  client?.close();
  client = null;
  // keep a playback-only context briefly? no: speech after the session ends is not expected
  await audio?.close();
  audio = null;
  level = 0;
}

let playback: AudioPipeline | null = null;
async function play(b64: string): Promise<void> {
  const wav = base64ToArrayBuffer(b64);
  if (audio) {
    await audio.play(wav);
    return;
  }
  playback ??= new AudioPipeline({ streamId: "", includeMic: false, workletUrl: "", onFrame: () => undefined });
  await playback.play(wav);
}

chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse) => {
  if (!isFor(raw, "offscreen")) return;
  const msg = raw as ToOffscreen;
  switch (msg.kind) {
    case "offscreen/start":
      start(msg.config).then(
        () => sendResponse({ ok: true }),
        (e: Error) => sendResponse({ ok: false, error: e.message, errorKind: "capture" }),
      );
      return true;
    case "offscreen/send":
      client?.send(msg.msg);
      sendResponse({ ok: !!client });
      return;
    case "offscreen/stop":
      void gracefulStop();
      sendResponse({ ok: true });
      return;
    case "offscreen/close":
      void finish();
      sendResponse({ ok: true });
      return;
    case "offscreen/status": {
      const status: OffscreenStatus = { running: !!client, meetingId: config?.meetingId ?? null, conn: client?.connState ?? "idle" };
      sendResponse({ ok: true, ...status });
      return;
    }
    case "offscreen/play":
      play(msg.wavB64).then(
        () => sendResponse({ ok: true }),
        (e: Error) => sendResponse({ ok: false, error: e.message }),
      );
      return true;
  }
});

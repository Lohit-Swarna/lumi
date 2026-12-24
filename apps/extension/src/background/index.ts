// Service worker: state owner and message relay.
//  - Tracks Google Meet tabs (reported by the content script) and shows the toolbar badge.
//  - Starts / stops sessions: REST session creation, tab capture stream id, offscreen document.
//  - Relays content script <-> offscreen document (WebSocket) <-> side panel.
//  - Persists everything in chrome.storage.session so an MV3 worker restart never loses a session.

import { build } from "../shared/protocol";
import type { ClientMessage, ServerEvent } from "../shared/protocol";
import {
  BackendError, createSession, sessionBody, stopMeeting, streamUrl, approveInteraction, dismissInteraction, answerToolApproval,
  describeScreen, getHealth, listDetections, reportDetection, respondDetection, wsUrlFor, type Conn,
} from "../shared/backend";
import { resolveConn, type ResolvedConn } from "../shared/conn";
import { PAIRING_KEY, UNPAIRED, connectNativeSend, pair, sanitizePairState, type PairState } from "../shared/pairing";
import {
  ASK_GRACE_MS, PROMPTS_KEY, REPORTED_KEY, answered, badgeFor, isPromptLive, makePrompt, planFor, type JoinPrompt,
} from "../shared/companion";
import type { Detection, Meeting } from "../shared/types";
import { applyEvent, emptyFeed, resolveApproval, setInteractionStatus, type Feed } from "../shared/feed";
import { isApprovalDecision } from "../shared/approvals";
import { isFor, type OffscreenStartConfig, type Reply, type ToContent, type ToOffscreen, type ToWorker } from "../shared/messages";
import { isLocalUrl, loadSettings, meetingDashboardUrl, migrateStoredSettings, originPattern, SETTINGS_KEY, type Settings } from "../shared/settings";
import { friendlyText } from "../shared/words";
import {
  CONSENT_KEY, FEED_KEY, IDLE_SESSION, isActive, isMeetPageUrl, MEET_TABS_KEY, SESSION_KEY, canonicalMeetUrl, meetingCodeFromUrl,
  type ErrorKind, type MeetState, type SessionState,
} from "../shared/state";

declare const __MEETMIND_TEST__: boolean;
const TEST_BUILD = typeof __MEETMIND_TEST__ !== "undefined" && __MEETMIND_TEST__;

const OFFSCREEN_URL = "offscreen.html";
const MAIN_HOOK_ID = "meetmind-speak-into-call";
const REC_COLOR = "#dc2626";

// ------------------------------------------------------------------ state (memory cache + storage.session)

let session: SessionState = { ...IDLE_SESSION };
let feed: Feed = emptyFeed();
let meetTabs: Record<string, MeetState> = {};
let consented: Record<string, boolean> = {};
/** Lumi's open "Can I join in?" prompts, by tab id. */
let prompts: Record<string, JoinPrompt> = {};
/** Meetings already reported to the backend, by tab id (one report per meeting code). */
let reported: Record<string, { code: string; detectionId: string | null }> = {};
/** Test builds use a shorter grace period before the extension shows its own prompt. */
let graceMs = TEST_BUILD ? 500 : ASK_GRACE_MS;

const ready: Promise<void> = (async () => {
  const got = await chrome.storage.session.get([SESSION_KEY, FEED_KEY, MEET_TABS_KEY, CONSENT_KEY, PROMPTS_KEY, REPORTED_KEY]);
  prompts = (got[PROMPTS_KEY] as Record<string, JoinPrompt> | undefined) ?? {};
  reported = (got[REPORTED_KEY] as typeof reported | undefined) ?? {};
  session = { ...IDLE_SESSION, ...(got[SESSION_KEY] as Partial<SessionState> | undefined) };
  feed = (got[FEED_KEY] as Feed | undefined) ?? emptyFeed();
  meetTabs = (got[MEET_TABS_KEY] as Record<string, MeetState> | undefined) ?? {};
  consented = (got[CONSENT_KEY] as Record<string, boolean> | undefined) ?? {};
  await recoverAfterRestart();
})();

// ------------------------------------------------------------------ pairing with the Lumi app (native messaging)

let pairing: PairState = { ...UNPAIRED };
let pairingLoaded: Promise<void> | null = null;
let pairingRun: Promise<PairState> | null = null;
/** Test builds can swap the native messaging transport and shorten the retries. */
let pairOpts: { attempts?: number; delayMs?: number } = TEST_BUILD ? { attempts: 6, delayMs: 300 } : {};

async function loadPairing(): Promise<void> {
  pairingLoaded ??= chrome.storage.local.get(PAIRING_KEY).then((got) => {
    pairing = sanitizePairState(got[PAIRING_KEY]);
  });
  await pairingLoaded;
}

async function savePairing(next: PairState): Promise<void> {
  pairing = next;
  await chrome.storage.local.set({ [PAIRING_KEY]: next });
}

/**
 * Pair with the Lumi app on this computer (one run at a time). `force` asks again even when paired (the app
 * picks a new address and key every time it starts, so a refused or failed call re-pairs).
 */
async function ensurePaired(force = false): Promise<PairState> {
  await loadPairing();
  if (!force && pairing.status === "paired") return pairing;
  pairingRun ??= (async () => {
    if (pairing.status !== "paired") await savePairing({ ...pairing, status: "checking" });
    const next = await pair(connectNativeSend(), {
      ...pairOpts,
      onProgress: (st) => void savePairing({ ...st, account: pairing.account }),
    });
    await savePairing(next);
    return next;
  })().finally(() => {
    pairingRun = null;
  });
  return pairingRun;
}

/** Where to reach Lumi now: the team address, else the paired app (pairing first when needed). */
async function currentConn(settings?: Settings): Promise<ResolvedConn | null> {
  const s = settings ?? (await loadSettings());
  if (s.backendUrl) return resolveConn(s, pairing);
  await loadPairing();
  return resolveConn(s, pairing.status === "paired" ? pairing : await ensurePaired());
}

const NOT_CONNECTED = "Lumi isn't open on this computer. Open Lumi, then try again.";

/**
 * Run a call against Lumi. With the paired app, a refused key or no answer means the app restarted (new
 * address and key): pair again once and retry.
 */
async function withConn<T>(fn: (conn: ResolvedConn) => Promise<T>, settings?: Settings): Promise<T> {
  const conn = await currentConn(settings);
  if (!conn) throw new BackendError("network", NOT_CONNECTED);
  try {
    return await fn(conn);
  } catch (e) {
    if (conn.team || !(e instanceof BackendError) || (e.kind !== "auth" && e.kind !== "network")) throw e;
    const again = await ensurePaired(true);
    const next = resolveConn({ backendUrl: "", apiToken: "" }, again);
    if (!next) throw new BackendError("network", NOT_CONNECTED);
    return fn(next);
  }
}

async function setSession(patch: Partial<SessionState>): Promise<void> {
  session = { ...session, ...patch };
  await chrome.storage.session.set({ [SESSION_KEY]: session });
}

let feedTimer: ReturnType<typeof setTimeout> | null = null;
function saveFeedSoon(immediate = false): void {
  if (immediate) {
    if (feedTimer) clearTimeout(feedTimer);
    feedTimer = null;
    void chrome.storage.session.set({ [FEED_KEY]: feed });
    return;
  }
  if (feedTimer) return;
  feedTimer = setTimeout(() => {
    feedTimer = null;
    void chrome.storage.session.set({ [FEED_KEY]: feed });
  }, 250);
}

function saveMeetTabs(): Promise<void> {
  return chrome.storage.session.set({ [MEET_TABS_KEY]: meetTabs });
}

function savePrompts(): Promise<void> {
  return chrome.storage.session.set({ [PROMPTS_KEY]: prompts });
}

function saveReported(): Promise<void> {
  return chrome.storage.session.set({ [REPORTED_KEY]: reported });
}

/** After a worker restart: if a session was active, make sure its offscreen document still exists. */
async function recoverAfterRestart(): Promise<void> {
  if (!isActive(session)) {
    await refreshAllBadges();
    return;
  }
  const alive = await hasOffscreen();
  let running = false;
  if (alive) {
    const status = (await toOffscreen({ target: "offscreen", kind: "offscreen/status" })) as Reply & { running?: boolean; meetingId?: string };
    running = !!status?.running && status.meetingId === session.meetingId;
  }
  if (!running) {
    if (session.status === "stopping") {
      await finishEnded("The session was stopped.");
    } else {
      await failSession("capture", "Audio capture stopped unexpectedly (Chrome closed the capture). Start again to continue.");
    }
  }
  await refreshAllBadges();
}

// ------------------------------------------------------------------ messaging helpers

async function toOffscreen(msg: ToOffscreen): Promise<Reply | undefined> {
  try {
    return (await chrome.runtime.sendMessage(msg)) as Reply;
  } catch {
    return undefined;
  }
}

async function toContent(tabId: number, msg: ToContent): Promise<Reply | undefined> {
  try {
    return (await chrome.tabs.sendMessage(tabId, msg)) as Reply;
  } catch {
    return undefined;
  }
}

async function hasOffscreen(): Promise<boolean> {
  const url = chrome.runtime.getURL(OFFSCREEN_URL);
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] });
  return contexts.length > 0;
}

let creatingOffscreen: Promise<void> | null = null;
async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.USER_MEDIA],
      justification: "Capture the Google Meet tab audio the user asked Lumi to transcribe, and send it to the user's own Lumi.",
    })
    .finally(() => {
      creatingOffscreen = null;
    });
  await creatingOffscreen;
}

async function closeOffscreen(): Promise<void> {
  try {
    if (await hasOffscreen()) await chrome.offscreen.closeDocument();
  } catch {
    /* already closed */
  }
}

// ------------------------------------------------------------------ badge

async function setBadge(tabId: number | undefined, text: string, color: string): Promise<void> {
  const details = tabId === undefined ? {} : { tabId };
  try {
    await chrome.action.setBadgeText({ ...details, text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ ...details, color });
      await chrome.action.setBadgeTextColor?.({ ...details, color: "#ffffff" });
    }
  } catch {
    /* tab gone */
  }
}

async function refreshBadge(tabId: number): Promise<void> {
  const b = badgeFor({
    recording: isActive(session) && session.tabId === tabId,
    prompt: isPromptLive(prompts[String(tabId)]),
    inCall: !!meetTabs[String(tabId)]?.inCall,
  });
  return setBadge(tabId, b.text, b.color);
}

async function refreshAllBadges(): Promise<void> {
  // global badge: REC while any session records, so the indicator is visible from every tab
  await setBadge(undefined, isActive(session) ? "REC" : "", REC_COLOR);
  for (const id of Object.keys(meetTabs)) await refreshBadge(Number(id));
  if (session.tabId !== null) await refreshBadge(session.tabId);
}

// ------------------------------------------------------------------ session lifecycle

function errorKindOf(e: unknown): ErrorKind {
  if (e instanceof BackendError) {
    if (e.kind === "network") return "backend_down";
    if (e.kind === "auth") return "auth";
    if (e.kind === "not_found") return "not_found";
  }
  return "other";
}

async function hasBackendPermission(s: Settings): Promise<boolean> {
  // Lumi on this computer answers on a loopback address, which the manifest already allows.
  if (!s.backendUrl || isLocalUrl(s.backendUrl)) return true;
  const pattern = originPattern(s.backendUrl);
  if (!pattern) return false;
  return chrome.permissions.contains({ origins: [pattern] });
}

/** Link to a meeting's page: on a team's Lumi (or the hidden override); the app on this computer has its own window. */
function pageLink(s: Settings, conn: ResolvedConn, meetingId: string): string {
  return meetingDashboardUrl(s, conn.team ? conn.backendUrl : "", meetingId);
}

interface StartOpts {
  synthetic?: boolean;
  /** Answer this detection with "join" and use the session the backend creates for it. */
  detectionId?: string | null;
  /** Join quietly: only listen and take notes (response policy "silent"). */
  quiet?: boolean;
}

async function startSession(tabId: number, consent: boolean, opts: StartOpts = {}): Promise<Reply> {
  await ready;
  if (isActive(session)) {
    if (session.tabId === tabId) return { ok: true, already: true };
    return { ok: false, errorKind: "busy", error: "Lumi is already transcribing another tab. Stop it first." };
  }
  const settings = await loadSettings();
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { ok: false, errorKind: "meet", error: "The Meet tab is no longer open." };
  }
  const url = tab.url ?? "";
  const code = meetingCodeFromUrl(url);
  if (!isMeetPageUrl(url) || !code) {
    return { ok: false, errorKind: "meet", error: "Open a Google Meet meeting (meet.google.com/abc-defg-hij) in this tab first." };
  }
  if (!consent && !consented[code]) {
    return { ok: false, errorKind: "consent", error: "Confirm that you have told participants this meeting is transcribed." };
  }
  if (!(await hasBackendPermission(settings))) {
    return { ok: false, errorKind: "permission", error: "Chrome needs your OK before Lumi can reach your team's Lumi. Open Settings > For IT teams and press Save." };
  }
  consented[code] = true;
  await chrome.storage.session.set({ [CONSENT_KEY]: consented });
  // A start while Lumi is asking (or from the prompt itself) answers that detection.
  const prompt = prompts[String(tabId)];
  const detectionId = opts.detectionId !== undefined ? opts.detectionId : prompt?.meetingCode === code ? prompt.detectionId : null;
  const quiet = opts.quiet ?? (prompt?.meetingCode === code && prompt.decision === "quiet");

  const meet = meetTabs[String(tabId)];
  const title = meet?.title || tab.title?.replace(/^Meet\s*[-–]\s*/, "") || "";
  feed = emptyFeed();
  saveFeedSoon(true);
  await setSession({
    ...IDLE_SESSION,
    status: "starting",
    tabId,
    meetingUrl: canonicalMeetUrl(url),
    meetingCode: code,
    title: title === code ? "" : title,
    botName: settings.botName,
    includeMic: settings.includeMic,
  });

  let conn: ResolvedConn | null = null;
  let meetingId: string;
  let wsUrl: string | null = null;
  try {
    conn = await currentConn(settings);
    if (!conn) throw new BackendError("network", NOT_CONNECTED);
    if (!conn.team) {
      // make sure the key still works (the app may have restarted since pairing)
      try {
        await getHealth(conn);
      } catch (e) {
        if (e instanceof BackendError && (e.kind === "auth" || e.kind === "network")) {
          const again = resolveConn(settings, await ensurePaired(true));
          if (!again) throw new BackendError("network", NOT_CONNECTED);
          conn = again;
        }
      }
    }
    let meeting: Meeting | undefined;
    if (detectionId) {
      // The backend creates the session for an answered detection (mode "local", same stream protocol).
      try {
        const r = await respondDetection(conn!, detectionId, { action: "join", mode: "listen_local" });
        if (r?.meeting?.id) {
          meeting = r.meeting;
          wsUrl = r.stream_url ? wsUrlFor(conn!, r.stream_url) : null;
        }
      } catch (e) {
        if (e instanceof BackendError && (e.kind === "auth" || e.kind === "network")) throw e;
        // expired / already answered / older backend: fall back to a plain extension session
      }
      await clearPrompt(tabId);
    }
    if (!meeting) {
      const body = sessionBody(quiet ? { ...settings, responsePolicy: "silent" } : settings, session.meetingUrl, session.title || undefined);
      meeting = await createSession(conn!, body);
    }
    meetingId = meeting.id;
    feed = { ...emptyFeed(meeting.id), meeting };
    saveFeedSoon(true);
  } catch (e) {
    const kind = errorKindOf(e);
    await failSession(kind, (e as Error).message);
    return { ok: false, errorKind: kind, error: (e as Error).message };
  }
  const c = conn!;
  await setSession({ meetingId, dashboardLink: pageLink(settings, c, meetingId) });

  let streamId: string;
  try {
    if (TEST_BUILD && opts.synthetic) streamId = "synthetic";
    else streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (e) {
    void stopMeeting(c, meetingId).catch(() => undefined);
    const message = "Chrome didn't let Lumi hear this tab. Click the Lumi icon in the toolbar while the meeting tab is open, then press Start.";
    await failSession("capture", message);
    return { ok: false, errorKind: "capture", error: message };
  }

  const config: OffscreenStartConfig = {
    meetingId,
    wsUrl: wsUrl ?? streamUrl(c, meetingId),
    backendUrl: c.backendUrl,
    apiToken: c.apiToken,
    streamId,
    includeMic: settings.includeMic,
  };
  await ensureOffscreen();
  const reply = await toOffscreen({ target: "offscreen", kind: "offscreen/start", config });
  if (!reply?.ok) {
    void stopMeeting(c, meetingId).catch(() => undefined);
    const message = friendlyText(reply?.error, "Lumi couldn't start listening to this tab.");
    await failSession("capture", message);
    await closeOffscreen();
    return { ok: false, errorKind: "capture", error: message };
  }

  await setSession({ status: "live", startedAt: Date.now(), conn: "connecting" });
  reported[String(tabId)] = { code, detectionId: detectionId ?? reported[String(tabId)]?.detectionId ?? null };
  await saveReported();
  await clearPrompt(tabId);
  await refreshAllBadges();
  await toContent(tabId, { target: "content", kind: "content/session", active: true, botName: settings.botName });
  return { ok: true, meetingId };
}

async function stopSession(reason = ""): Promise<Reply> {
  await ready;
  if (!isActive(session)) return { ok: true };
  if (session.status === "stopping") return { ok: true };
  const tabId = session.tabId;
  await setSession({ status: "stopping", level: 0 });
  if (reason) feed = { ...feed, errors: [...feed.errors, { message: reason, at: Date.now() }].slice(-5) };
  saveFeedSoon(true);
  if (tabId !== null) await toContent(tabId, { target: "content", kind: "content/session", active: false, botName: session.botName });
  await refreshAllBadges();
  if (await hasOffscreen()) {
    await toOffscreen({ target: "offscreen", kind: "offscreen/stop" });
  } else if (session.meetingId) {
    const id = session.meetingId;
    await withConn((conn) => stopMeeting(conn, id)).catch(() => undefined);
    await finishEnded("");
  }
  return { ok: true };
}

async function finishEnded(note: string): Promise<void> {
  const tabId = session.tabId;
  await setSession({ status: "ended", endedAt: Date.now(), level: 0, conn: "closed" });
  if (note) feed = { ...feed, errors: [...feed.errors, { message: note, at: Date.now() }].slice(-5) };
  saveFeedSoon(true);
  if (tabId !== null) await toContent(tabId, { target: "content", kind: "content/session", active: false, botName: session.botName });
  await refreshAllBadges();
  setTimeout(() => void closeOffscreenIfIdle(), 3000);
}

async function failSession(kind: ErrorKind, message: string): Promise<void> {
  const tabId = session.tabId;
  await setSession({ status: "error", error: { kind, message }, level: 0, conn: "closed", endedAt: Date.now() });
  if (tabId !== null) await toContent(tabId, { target: "content", kind: "content/session", active: false, botName: session.botName });
  await refreshAllBadges();
  setTimeout(() => void closeOffscreenIfIdle(), 1000);
}

async function closeOffscreenIfIdle(): Promise<void> {
  if (!isActive(session)) await closeOffscreen();
}

// ------------------------------------------------------------------ server events

async function onServerEvent(ev: ServerEvent): Promise<void> {
  if (ev.meeting_id && session.meetingId && ev.meeting_id !== session.meetingId) return;
  switch (ev.type) {
    case "send_chat":
      if (session.tabId !== null && isActive(session)) {
        await toContent(session.tabId, { target: "content", kind: "content/sendChat", text: ev.data.text, interactionId: ev.data.interaction_id });
      }
      return;
    case "speak": {
      await toOffscreen({ target: "offscreen", kind: "offscreen/play", wavB64: ev.data.wav_b64 });
      const s = await loadSettings();
      const meet = session.tabId !== null ? meetTabs[String(session.tabId)] : undefined;
      if (s.speakIntoCall && meet?.hookActive && session.tabId !== null) {
        await toContent(session.tabId, { target: "content", kind: "content/speak", wavB64: ev.data.wav_b64 });
      }
      feed = applyEvent(feed, { type: "speaking", meeting_id: ev.meeting_id, data: { text: ev.data.text ?? "" } });
      saveFeedSoon();
      return;
    }
    case "ping":
      return;
    case "capture_screen":
      // Lumi asks for a look at the shared screen ("Lumi, what's on the screen?")
      if (isActive(session)) void captureScreen(ev.data.request_id);
      return;
    case "stopped_listening":
      feed = applyEvent(feed, ev);
      saveFeedSoon(true);
      // "Lumi, stop listening" works for anyone: stop capturing right away
      if (isActive(session) && session.status !== "stopping") await stopSession("");
      return;
    default:
      feed = applyEvent(feed, ev);
      saveFeedSoon(ev.type === "summary" || ev.type === "suggestion" || ev.type === "tool_approval" || ev.type === "tool_approval_resolved");
      if (ev.type === "status" && ev.data.title && !session.title) await setSession({ title: ev.data.title });
      if (ev.type === "summary" && session.status === "stopping") await finishEnded("");
  }
}

// ------------------------------------------------------------------ meet tab tracking

const leaveTimers = new Map<number, ReturnType<typeof setTimeout>>();

async function onMeetState(tabId: number, state: Omit<MeetState, "tabId" | "updatedAt">): Promise<Reply> {
  await ready;
  const prev = meetTabs[String(tabId)];
  meetTabs[String(tabId)] = { ...state, tabId, updatedAt: Date.now() };
  await saveMeetTabs();
  if (!prev || prev.inCall !== state.inCall) await refreshBadge(tabId);
  const mine = isActive(session) && session.tabId === tabId;
  if (mine) {
    if (state.meetingCode !== session.meetingCode) {
      await stopSession("The Meet tab moved to another page, so transcription stopped.");
    } else if (!state.inCall) {
      // Meet re-renders its toolbar at times: only stop if the call is still gone a few seconds later
      if (!leaveTimers.has(tabId)) {
        leaveTimers.set(
          tabId,
          setTimeout(() => {
            leaveTimers.delete(tabId);
            const cur = meetTabs[String(tabId)];
            if (isActive(session) && session.tabId === tabId && !cur?.inCall) void stopSession("You left the call, so transcription stopped.");
          }, 5000),
        );
      }
    } else {
      const t = leaveTimers.get(tabId);
      if (t) clearTimeout(t);
      leaveTimers.delete(tabId);
      if (state.title && state.title !== session.title) await setSession({ title: state.title });
    }
  }
  if (state.inCall && !mine) void maybeReportMeeting(tabId);
  const prompt = prompts[String(tabId)];
  if (prompt && state.meetingCode !== prompt.meetingCode) await clearPrompt(tabId);
  else if (prompt && !state.inCall) schedulePromptLeave(tabId);
  const settings = await loadSettings();
  return { ok: true, sessionActive: isActive(session) && session.tabId === tabId && session.status !== "stopping", botName: settings.botName, speakIntoCall: settings.speakIntoCall };
}

// ------------------------------------------------------------------ "Can I join in?" (companion detections)

async function clearPrompt(tabId: number): Promise<void> {
  if (!prompts[String(tabId)]) return;
  delete prompts[String(tabId)];
  await savePrompts();
  await refreshBadge(tabId);
}

async function setPrompt(p: JoinPrompt): Promise<void> {
  prompts[String(p.tabId)] = p;
  await savePrompts();
  await refreshBadge(p.tabId);
  setTimeout(() => {
    const cur = prompts[String(p.tabId)];
    if (cur && cur.detectionId === p.detectionId && !isPromptLive(cur)) void clearPrompt(p.tabId);
  }, Math.max(0, p.expiresAt - Date.now()) + 200);
}

const promptLeaveTimers = new Map<number, ReturnType<typeof setTimeout>>();
/** The call controls vanished: drop the prompt if the call is still gone a few seconds later. */
function schedulePromptLeave(tabId: number): void {
  if (promptLeaveTimers.has(tabId)) return;
  promptLeaveTimers.set(
    tabId,
    setTimeout(() => {
      promptLeaveTimers.delete(tabId);
      if (!meetTabs[String(tabId)]?.inCall) void clearPrompt(tabId);
    }, 5000),
  );
}

/**
 * Report a Meet call to the backend once per meeting (POST /api/companion/detections, source "extension") so the
 * desktop app can ask "Can I join in?". If nobody answered after a short grace period (no desktop app), the
 * extension follows the decision itself: a prompt for "ask", or, for "join" / "quiet", an automatic start only
 * when the user already confirmed consent for this meeting in this browser session.
 */
async function maybeReportMeeting(tabId: number): Promise<void> {
  await ready;
  const key = String(tabId);
  const m = meetTabs[key];
  const code = m?.meetingCode;
  if (!m?.inCall || !code || reported[key]?.code === code) return;
  if (isActive(session) && session.tabId === tabId) return;
  reported[key] = { code, detectionId: null };
  await saveReported();
  const settings = await loadSettings();
  if (!(await hasBackendPermission(settings))) return;
  const conn = await currentConn(settings).catch(() => null);
  if (!conn) return; // Lumi isn't open: the manual Start flow still explains what to do
  let d: Detection;
  try {
    d = await reportDetection(conn, { source: "extension", app: "google_meet", url: canonicalMeetUrl(m.url), ...(m.title ? { title: m.title } : {}), started_at: new Date().toISOString() });
  } catch {
    return; // older backend without companion endpoints, or offline: the manual Start flow is unchanged
  }
  if (!d?.id || reported[key]?.code !== code) return;
  reported[key] = { code, detectionId: d.id };
  await saveReported();
  if (d.decision === "ignore") return;
  setTimeout(() => void afterGrace(tabId, code, d, conn), graceMs);
}

async function afterGrace(tabId: number, code: string, d: Detection, conn: Conn): Promise<void> {
  await ready;
  if (meetTabs[String(tabId)]?.meetingCode !== code) return;
  if (isActive(session) && session.tabId === tabId) return;
  let current = d;
  try {
    const found = (await listDetections(conn)).find((x) => x.id === d.id);
    if (found) current = { ...d, ...found };
  } catch {
    /* list not available: act on the original decision */
  }
  if (answered(current)) return;
  const plan = planFor(current, { consented: !!consented[code] });
  const title = meetTabs[String(tabId)]?.title ?? "";
  if (plan === "prompt") return setPrompt(makePrompt(tabId, code, title, current));
  if (plan === "autostart") {
    const r = await startSession(tabId, false, { detectionId: current.id, quiet: current.decision === "quiet" });
    if (!r.ok && r.errorKind !== "busy")
      await setPrompt(makePrompt(tabId, code, title, { ...current, decision: current.decision }, Date.now(), "Lumi couldn't start on its own here. Press Join to start it."));
  }
}

async function answerPrompt(tabId: number, action: "join" | "decline", consent: boolean, opts: { synthetic?: boolean } = {}): Promise<Reply> {
  await ready;
  const p = prompts[String(tabId)];
  if (action === "decline") {
    await clearPrompt(tabId);
    if (p) void withConn((conn) => respondDetection(conn, p.detectionId, { action: "decline" })).catch(() => undefined);
    return { ok: true };
  }
  return startSession(tabId, consent, { ...opts, detectionId: p?.detectionId ?? null, quiet: p?.decision === "quiet" });
}

/** Drop the prompt if someone else (desktop app, dashboard) answered meanwhile, or it expired. */
async function refreshPrompt(tabId: number): Promise<Reply> {
  await ready;
  const p = prompts[String(tabId)];
  if (!p) return { ok: true, prompt: false };
  if (!isPromptLive(p)) {
    await clearPrompt(tabId);
    return { ok: true, prompt: false };
  }
  try {
    const found = (await withConn((conn) => listDetections(conn))).find((x) => x.id === p.detectionId);
    if (found && answered(found)) {
      await clearPrompt(tabId);
      return { ok: true, prompt: false };
    }
  } catch {
    /* keep it */
  }
  return { ok: true, prompt: true };
}

// ------------------------------------------------------------------ v4: describe the shared screen

let capturing = false;

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64 = ""] = dataUrl.split(",", 2);
  const type = /data:([^;]+)/.exec(head)?.[1] ?? "image/png";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Take a picture of the meeting tab (what the call shows, including a shared screen) and ask Lumi to describe
 * it. The picture goes only to the user's Lumi and is not kept there. Asked by the side panel's button or by
 * Lumi itself (`capture_screen`, when someone says "Lumi, what's on the screen?").
 */
async function captureScreen(requestId?: string): Promise<Reply> {
  await ready;
  if (!isActive(session) || session.tabId === null || !session.meetingId) return { ok: false, error: "Start Lumi in a meeting first." };
  if (capturing) return { ok: false, error: "Lumi is already looking at the screen." };
  capturing = true;
  const meetingId = session.meetingId;
  try {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.get(session.tabId);
      if (!tab.active) tab = await chrome.tabs.update(session.tabId, { active: true }) ?? tab;
    } catch {
      return { ok: false, error: "The meeting tab is no longer open." };
    }
    let dataUrl: string;
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    } catch {
      return {
        ok: false,
        errorKind: "permission",
        error: "Chrome didn't let Lumi see the meeting tab. Click the Lumi icon in the toolbar on the meeting tab once, then try again.",
      };
    }
    const r = await withConn((conn) => describeScreen(conn, meetingId, dataUrlToBlob(dataUrl), requestId));
    if (r.text) {
      feed = applyEvent(feed, { type: "screen_description", meeting_id: meetingId, data: { text: r.text, asked_by: requestId ? undefined : "You" } });
      saveFeedSoon(true);
    } else if (!requestId && session.status === "live") {
      // Lumi keeps the picture for a moment; asking about it makes Lumi describe it (screen_description event)
      sendToStream(build.ask("What's on the screen?"));
    }
    return { ok: true, text: r.text, waiting: !r.text };
  } catch (e) {
    return { ok: false, error: e instanceof BackendError ? e.message : "Lumi couldn't describe the screen just now." };
  } finally {
    capturing = false;
  }
}

function sendToStream(msg: ClientMessage): void {
  void toOffscreen({ target: "offscreen", kind: "offscreen/send", msg });
}

async function handle(msg: ToWorker, sender: chrome.runtime.MessageSender): Promise<Reply> {
  await ready;
  const senderTab = sender.tab?.id;
  const fromSessionTab = senderTab !== undefined && senderTab === session.tabId && session.status === "live";
  switch (msg.kind) {
    case "meet/state":
      if (senderTab === undefined) return { ok: false };
      return onMeetState(senderTab, msg.state);
    case "meet/chat":
      if (fromSessionTab) sendToStream(build.chat(msg.sender, msg.text));
      return { ok: true };
    case "meet/participants":
      if (fromSessionTab) sendToStream(build.participants(msg.names));
      return { ok: true };
    case "meet/chatSent":
      if (senderTab !== session.tabId) return { ok: false };
      if (msg.ok) sendToStream(build.chatSent(msg.text));
      else {
        feed = { ...feed, errors: [...feed.errors, { message: `Could not post in the Meet chat: ${msg.error ?? "unknown error"}`, at: Date.now() }].slice(-5) };
        saveFeedSoon(true);
      }
      return { ok: true };
    case "pill/stop":
      if (senderTab !== session.tabId) return { ok: false };
      return stopSession();
    case "session/start":
      return startSession(msg.tabId, msg.consent);
    case "session/stop":
      return stopSession();
    case "session/ask": {
      const q = msg.question.trim();
      if (!q) return { ok: false, error: "Empty question" };
      if (session.status !== "live") return { ok: false, error: "Start a session to ask questions." };
      sendToStream(build.ask(q));
      feed = applyEvent(feed, { type: "thinking", meeting_id: session.meetingId ?? "", data: { question: q, asker: "You", channel: "extension" } });
      saveFeedSoon(true);
      return { ok: true };
    }
    case "session/approve":
    case "session/dismiss": {
      const id = msg.interactionId;
      if (session.status === "live") {
        sendToStream(msg.kind === "session/approve" ? build.approve(id, { chat: msg.chat, voice: msg.voice }) : build.dismiss(id));
      } else if (session.meetingId) {
        const mid = session.meetingId;
        try {
          if (msg.kind === "session/approve") await withConn((conn) => approveInteraction(conn, mid, id, { chat: msg.chat, voice: msg.voice }));
          else await withConn((conn) => dismissInteraction(conn, mid, id));
        } catch (e) {
          return { ok: false, error: (e as Error).message };
        }
      }
      feed = setInteractionStatus(feed, id, msg.kind === "session/approve" ? "approved" : "dismissed");
      saveFeedSoon(true);
      return { ok: true };
    }
    case "session/toolApproval": {
      const meetingId = (feed.approvals ?? []).find((a) => a.id === msg.approvalId)?.meeting_id || session.meetingId;
      if (!meetingId || !msg.approvalId || !isApprovalDecision(msg.decision)) return { ok: false, error: "Nothing is waiting for an answer." };
      try {
        await withConn((conn) => answerToolApproval(conn, meetingId, msg.approvalId, msg.decision));
      } catch (e) {
        // already answered elsewhere or ran out: drop it here too
        if (e instanceof BackendError && (e.kind === "not_found" || e.status === 409)) {
          feed = resolveApproval(feed, msg.approvalId);
          saveFeedSoon(true);
        }
        return { ok: false, error: (e as Error).message };
      }
      feed = resolveApproval(feed, msg.approvalId);
      saveFeedSoon(true);
      return { ok: true };
    }
    case "pair/refresh": {
      const s = await loadSettings();
      if (s.backendUrl) return { ok: true, team: true, pairing };
      const p = await ensurePaired(!!msg.force);
      return { ok: p.status === "paired", team: false, pairing: p };
    }
    case "session/screen":
      return captureScreen();
    case "prompt/answer":
      return answerPrompt(msg.tabId, msg.action, msg.consent);
    case "prompt/refresh":
      return refreshPrompt(msg.tabId);
    case "session/reset":
      if (isActive(session)) return { ok: false, error: "A session is running" };
      await setSession({ ...IDLE_SESSION });
      feed = emptyFeed();
      saveFeedSoon(true);
      await refreshAllBadges();
      return { ok: true };
    case "settings/changed": {
      await syncMainWorldHook();
      const s = await loadSettings();
      if (!s.backendUrl) void ensurePaired(false).catch(() => undefined);
      return { ok: true };
    }
    case "offscreen/event":
      await onServerEvent(msg.event);
      return { ok: true };
    case "offscreen/conn": {
      if (!isActive(session)) return { ok: true };
      const wasDown = session.backendDown;
      const backendDown = msg.state === "open" ? false : msg.info.backendDown ?? wasDown;
      await setSession({
        conn: msg.state,
        stats: msg.stats,
        level: Math.round(msg.level * 1000) / 1000,
        reconnectAttempt: msg.info.attempt,
        backendDown,
        error: msg.state === "open" ? null : session.error,
      });
      return { ok: true };
    }
    case "offscreen/fatal":
      if (msg.fatal === "ended") {
        if (session.status === "stopping") await finishEnded("");
        else if (session.status === "live" || session.status === "starting") await finishEnded("Lumi ended the session.");
      } else if (isActive(session)) {
        await failSession(msg.fatal === "auth" ? "auth" : "not_found", friendlyText(msg.message, msg.fatal === "auth" ? "Lumi didn't let this browser in." : "Lumi no longer has this session."));
      }
      return { ok: true };
    case "offscreen/audioError":
      if (msg.mic) await setSession({ micError: msg.message });
      else await failSession("capture", friendlyText(msg.message, "Lumi couldn't hear this tab."));
      return { ok: true };
    case "offscreen/closed":
      if (session.status === "stopping") await finishEnded(feed.summary ? "" : "The summary didn't arrive in time. It will be on the meeting's page in Lumi.");
      else if (session.status === "live") await failSession("other", "Lumi stopped answering, so the session ended.");
      setTimeout(() => void closeOffscreenIfIdle(), 1000);
      return { ok: true };
  }
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  if (!isFor(raw, "sw")) return;
  // only our own extension contexts and our content scripts talk to the worker
  if (sender.id !== chrome.runtime.id) return;
  handle(raw as ToWorker, sender).then(sendResponse, (e: Error) => sendResponse({ ok: false, error: e.message }));
  return true;
});

// ------------------------------------------------------------------ tabs

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    await ready;
    if (isActive(session) && session.tabId === tabId) await stopSession("The Meet tab was closed, so transcription stopped.");
    if (meetTabs[String(tabId)]) {
      delete meetTabs[String(tabId)];
      await saveMeetTabs();
    }
    if (reported[String(tabId)]) {
      delete reported[String(tabId)];
      await saveReported();
    }
    if (prompts[String(tabId)]) {
      delete prompts[String(tabId)];
      await savePrompts();
    }
  })();
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (!info.url) return;
  void (async () => {
    await ready;
    const code = meetingCodeFromUrl(info.url!);
    if (isActive(session) && session.tabId === tabId && (code !== session.meetingCode || !isMeetPageUrl(info.url!))) {
      await stopSession("The Meet tab moved to another page, so transcription stopped.");
    }
    if (!isMeetPageUrl(info.url!) && meetTabs[String(tabId)]) {
      delete meetTabs[String(tabId)];
      await saveMeetTabs();
      await refreshBadge(tabId);
    }
    if (prompts[String(tabId)] && prompts[String(tabId)].meetingCode !== code) await clearPrompt(tabId);
  })();
});

// ------------------------------------------------------------------ "Speak into the call" registration

async function syncMainWorldHook(): Promise<void> {
  const s = await loadSettings();
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [MAIN_HOOK_ID] }).catch(() => []);
  if (s.speakIntoCall && existing.length === 0) {
    await chrome.scripting.registerContentScripts([
      {
        id: MAIN_HOOK_ID,
        js: ["main-hook.js"],
        matches: ["https://meet.google.com/*"],
        runAt: "document_start",
        world: "MAIN",
        allFrames: false,
        persistAcrossSessions: true,
      },
    ]);
  } else if (!s.speakIntoCall && existing.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: [MAIN_HOOK_ID] });
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[SETTINGS_KEY]) void syncMainWorldHook();
});

// ------------------------------------------------------------------ install / startup

async function injectIntoOpenMeetTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: "https://meet.google.com/*" });
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    } catch {
      /* discarded or restricted tab */
    }
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
  void (async () => {
    if (details?.reason === "update") await migrateStoredSettings().catch(() => undefined);
    // find Lumi on this computer right away (no settings to type)
    const s = await loadSettings();
    if (!s.backendUrl) void ensurePaired(true).catch(() => undefined);
  })();
  void syncMainWorldHook();
  void injectIntoOpenMeetTabs();
});

chrome.runtime.onStartup.addListener(() => {
  void syncMainWorldHook();
  void loadSettings().then((s) => (s.backendUrl ? undefined : ensurePaired(true))).catch(() => undefined);
});

// ------------------------------------------------------------------ test hooks (test builds only)

if (TEST_BUILD) {
  (self as unknown as { __meetmindTest: unknown }).__meetmindTest = {
    startSession: (tabId: number, consent = true) => startSession(tabId, consent, { synthetic: true }),
    answerPrompt: (tabId: number, action: "join" | "decline", consent = false) => answerPrompt(tabId, action, consent, { synthetic: true }),
    setGraceMs: (ms: number) => void (graceMs = ms),
    pair: (force = true) => ensurePaired(force),
    setPairOptions: (o: { attempts?: number; delayMs?: number }) => void (pairOpts = o),
    captureScreen: (requestId?: string) => captureScreen(requestId),
    stopSession: () => stopSession(),
    state: async () => {
      await ready;
      return { session, feed, meetTabs, prompts, reported };
    },
  };
}

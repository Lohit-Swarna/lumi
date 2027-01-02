/**
 * In-browser fake of the Lumi API for demo mode. It answers every contract endpoint from fixtures,
 * keeps changes in memory for the session, and simulates a live meeting event stream.
 */
import { decide as decideJoin, isPending } from "../companion";
import { exportMeeting, recapText } from "../exporters";
import { isActive } from "../format";
import { deepMerge } from "../settings";
import type {
  Activity,
  Artifact,
  ArtifactKind,
  AskResult,
  CalendarEvent,
  EventChoice,
  Detection,
  DetectionResponse,
  DetectionResult,
  ExportFormat,
  Interaction,
  LiveEvent,
  Meeting,
  MeetingDetail,
  Models,
  SearchRecord,
  Segment,
  Settings,
  SettingsPatch,
  SetupProfile,
  SetupStatus,
  ShareTarget,
  SourceAggregate,
  Stats,
  Summary,
  ToolApproval,
  ToolGrant,
  WorkItem,
} from "../types";
import { normalizeItems } from "../workItems";
import { ApiError } from "../api";
import {
  buildActivity,
  buildDetail,
  buildDetections,
  buildSetup,
  demoIncomingDetection,
  buildFixtures,
  buildHealth,
  buildModels,
  buildSearches,
  DEFAULT_SETTINGS,
  iso,
  lastSevenDays,
  pipeline,
  src,
} from "./fixtures";
import { buildArtifacts, buildCalendar, decorateDetails, draftFor, memoryAnswer, reviseContent } from "./workspace";
import { demoConnectShare, demoShareConnections, demoSharePreview } from "./sharing";
import { addDemoScreens, DEMO_ACCOUNT, demoRecapEmail, demoSearch } from "./v4";

export const LIVE_ID = "a1f3c9d2";

export const demoConfig = { latency: 220, tick: 2800 };

interface DemoState {
  details: Map<string, MeetingDetail>;
  searches: SearchRecord[];
  activity: Activity[];
  settings: Settings;
  models: Models;
  detections: Detection[];
  setup: SetupStatus;
  seq: number;
  artifacts: Artifact[];
  approvals: ToolApproval[];
  calendar: CalendarEvent[];
}

let state: DemoState | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();

function db(): DemoState {
  if (state) return state;
  const details = buildFixtures().map(buildDetail);
  decorateDetails(details);
  addDemoScreens(details);
  state = {
    details: new Map(details.map((d) => [d.meeting.id, d])),
    searches: buildSearches(details),
    activity: buildActivity(details),
    settings: demoSettings(),
    models: buildModels(),
    detections: buildDetections(),
    setup: buildSetup(!demoFlag("setup")),
    seq: 1,
    artifacts: buildArtifacts(),
    approvals: [],
    calendar: buildCalendar(),
  };
  return state;
}

/** `?setup=1` (not ready yet) and `?detect=0` (no incoming meeting prompt) tweak the demo for screenshots. */
function demoFlag(name: string): boolean {
  try {
    const v = new URLSearchParams(location.search).get(name);
    if (v !== null) sessionStorage.setItem(`lumi.demo.${name}`, v);
    return (v ?? sessionStorage.getItem(`lumi.demo.${name}`)) === "1";
  } catch {
    return false;
  }
}
const demoFlagOff = (name: string) => {
  try {
    return (new URLSearchParams(location.search).get(name) ?? sessionStorage.getItem(`lumi.demo.${name}`)) === "0";
  } catch {
    return false;
  }
};

function demoSettings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  s.companion.calendar_ics_urls = ["https://calendar.google.com/calendar/ical/priya.raman%40harborpine.example/private-5f2c9a/basic.ics"];
  s.companion.apps.slack = "never";
  // The demo answers "Can I join?" prompts by listening on this computer (no bot can join a pretend call).
  s.companion.join_mode = "listen_local";
  s.companion.event_choices = { "evt-weekly-sync": "join", "evt-1on1-sam": "skip" };
  s.guests = { mode: "notes_only", team_domains: ["harborpine.example"], team_names: ["Priya Raman", "Sam Okafor", "Lena Fischer", "Diego Alvarez"] };
  return s;
}

/** Reset all demo state and stop the simulators (used by tests). */
export function resetDemo() {
  for (const t of timers) clearTimeout(t);
  timers.clear();
  state = null;
  subscribers.clear();
  liveLoopStarted = false;
  detectLoopStarted = false;
  setupRunning = false;
  scriptAt = 0;
  waitingAnswers.clear();
}

export const demoTimings = { incomingDetectionMs: 6000, setupStepMs: 450, draftMs: 2400 };

function later(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
  const t = setTimeout(() => {
    timers.delete(t);
    fn();
  }, ms);
  timers.add(t);
  return t;
}

const nextId = () => db().seq++;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ event bus

type Sub = { meeting: string; handler: (e: LiveEvent) => void };
const subscribers = new Set<Sub>();
let liveLoopStarted = false;
let detectLoopStarted = false;

export function demoSubscribe(meeting: string, handler: (e: LiveEvent) => void): () => void {
  const sub = { meeting, handler };
  subscribers.add(sub);
  if (!liveLoopStarted) {
    liveLoopStarted = true;
    later(1200, liveTick);
  }
  // A few seconds in, Lumi "notices" a new call on this computer and asks (the live toast and the
  // Detections card show it). `?detect=0` turns this off.
  if (meeting === "*" && !detectLoopStarted && !demoFlagOff("detect")) {
    detectLoopStarted = true;
    later(demoTimings.incomingDetectionMs, () => reportDetection(demoIncomingDetection()));
  }
  return () => subscribers.delete(sub);
}

/** Companion events (detections, setup) are not tied to a meeting, so they go to every subscriber. */
const GLOBAL_EVENTS = new Set<LiveEvent["type"]>(["meeting_detected", "detection_updated", "setup_progress", "setup_done", "model_pull"]);

function emit(e: LiveEvent) {
  for (const s of [...subscribers]) if (s.meeting === "*" || s.meeting === e.meeting_id || GLOBAL_EVENTS.has(e.type)) s.handler(e);
}

/** Push an event to the demo stream (tests). */
export const emitDemo = (e: LiveEvent): void => emit(e);

function recordActivity(meeting_id: string, a: Omit<Activity, "id" | "meeting_id" | "created_at" | "status"> & { status?: Activity["status"] }) {
  const act: Activity = { id: `d${nextId()}`, meeting_id, created_at: iso(Date.now()), status: "ok", ...a };
  db().activity.unshift(act);
  emit({ type: "activity", meeting_id, data: act });
}

function addSegment(d: MeetingDetail, speaker: string, text: string, extra: Partial<Segment> = {}): Segment {
  const last = d.segments[d.segments.length - 1];
  const started = new Date(d.meeting.started_at ?? d.meeting.created_at).getTime();
  const seg: Segment = {
    id: nextId() + 100000,
    meeting_id: d.meeting.id,
    created_at: iso(Date.now()),
    offset_s: Math.max(last ? last.offset_s + 3 : 0, Math.round((Date.now() - started) / 1000)),
    duration_s: Math.min(12, 2 + text.length / 16),
    speaker,
    source: "audio",
    text,
    language: "en",
    translation: "",
    ...extra,
  };
  d.segments.push(seg);
  return seg;
}

/** Emit a segment word-by-word like real streaming transcription (segment, then segment_update). */
function streamSegment(d: MeetingDetail, speaker: string, text: string, extra: Partial<Segment> = {}) {
  const seg = addSegment(d, speaker, text, extra);
  if (seg.source !== "audio") {
    emit({ type: "segment", meeting_id: d.meeting.id, data: seg });
    return;
  }
  const words = text.split(" ");
  const half = Math.max(1, Math.ceil(words.length / 2));
  emit({ type: "segment", meeting_id: d.meeting.id, data: { ...seg, text: words.slice(0, half).join(" "), translation: "" } });
  later(650, () => emit({ type: "segment_update", meeting_id: d.meeting.id, data: seg }));
  recordActivity(d.meeting.id, { agent: "transcription", action: "Transcribed segment", detail: `${speaker} · ${words.length} words`, duration_ms: 300 + ((seg.id * 37) % 300) });
  if (seg.translation) later(900, () => recordActivity(d.meeting.id, { agent: "translation", action: `Translated ${seg.language} → ${d.meeting.translate_to || "en"}`, detail: text.slice(0, 60), duration_ms: 260 }));
}

/** Run the agent pipeline for a question and finish with an answer or a suggestion. */
function answerFlow(d: MeetingDetail, interaction: Omit<Interaction, "id" | "meeting_id" | "created_at">, opts: { voice?: boolean } = {}) {
  const id = d.meeting.id;
  const steps = pipeline(interaction.question, interaction.asked_by, { voice: opts.voice, sources: interaction.sources.length }).slice(2);
  emit({ type: "thinking", meeting_id: id, data: { question: interaction.question, asker: interaction.asked_by, channel: String(interaction.channel) } });
  const stages: Record<string, string> = { context: "Reading meeting context", research: "Searching the web", answer: "Writing the answer" };
  let t = 300;
  for (const s of steps) {
    later(t, () => {
      if (stages[s.agent]) emit({ type: "progress", meeting_id: id, data: { question: interaction.question, stage: stages[s.agent] } });
      recordActivity(id, s);
    });
    t += Math.min(900, Math.max(250, s.duration_ms / 2));
  }
  later(t - 400, () => {
    const full: Interaction = { ...interaction, id: nextId() + 7000, meeting_id: id, created_at: iso(Date.now()) };
    d.interactions.push(full);
    if (full.status === "suggested") emit({ type: "suggestion", meeting_id: id, data: full });
    else {
      emit({ type: "interaction", meeting_id: id, data: full });
      if (full.channel !== "dashboard") {
        const seg = addSegment(d, d.meeting.bot_name, full.answer.replace(/\s*\[\d+\]/g, ""), { source: "assistant" });
        emit({ type: "segment", meeting_id: id, data: seg });
      }
      if (opts.voice) emit({ type: "speaking", meeting_id: id, data: { text: full.answer.replace(/\s*\[\d+\]/g, ""), duration_s: 4 } });
    }
    db().searches.unshift({ id: nextId() + 9000, meeting_id: id, created_at: iso(Date.now() - 1500), query: full.question, cached: false, latency_ms: 760, results: full.sources });
  });
}

// --- the scripted live meeting

interface SearchAsk {
  asker: string;
  line: string;
  question: string;
  query: string;
  answer: string;
  offline: string;
  sources: Interaction["sources"];
}

type ScriptStep =
  | { say: [string, string, Partial<Segment>?] }
  | { ask: Omit<Interaction, "id" | "meeting_id" | "created_at">; line: string }
  | { notes: string }
  | { item: WorkItem }
  | { search: SearchAsk }
  | { artifact: { kind: ArtifactKind; request: string; by: string; line: string } }
  | { screen: { by: string; line: string; text: string } }
  | { approval: { tool: "create_board" | "create_doc" | "share_recap"; by: string; request: string; line: string } }
  | { notice: "muted_by_host" };

const SCRIPT: ScriptStep[] = [
  { say: ["Lena Fischer", "I'd rather not rely on the guest Wi-Fi. It always slows down once the room fills up."] },
  { say: ["Priya Raman", "Agreed. Sam, how's the guest list coming along?"] },
  { say: ["Sam Okafor", "The invites are drafted. The early-access people get theirs a week before everyone else."] },
  { say: ["Diego Alvarez", "Y también en español para la tienda de Valencia, ¿verdad?", { language: "es", translation: "And in Spanish too for the Valencia store, right?" }] },
  { say: ["Priya Raman", "Yes, we'll send a Spanish version from the same design."] },
  {
    line: "Hey Lumi, how far ahead should we send invites for an evening event?",
    ask: {
      channel: "voice",
      asked_by: "Sam Okafor",
      question: "How far ahead should we send invites for an evening event?",
      answer:
        "For an evening event, most planners send invitations three to four weeks ahead, with a short reminder two or three days before [1]. An early-access group can get theirs a week earlier, so they feel first in line [1]. My take: send the early-access invites by the 20th and everyone else's a week later, with a reminder two days before the launch.",
      status: "suggested",
      sources: [{ index: 1, title: "When to send invitations for a launch event", url: "https://eventplannersguide.example/invitation-timing", domain: "eventplannersguide.example", snippet: "Send invitations three to four weeks ahead for an evening event, and a short reminder two or three days before.", score: 0.9, engine: "google" }],
      used_search: true,
      grounded: true,
      latency_ms: 1720,
    },
  },
  { say: ["Lena Fischer", "Three weeks sounds right. Any later and people already have plans."] },
  { notes: "- Venue: Riverside Hall holds 200 standing; Sam confirms the booking by Friday.\n- Catalog: Pressworks needs 8 working days after the final proof.\n- Livestream: use the hall's wired connection, not the guest Wi-Fi.\n- Invites: early-access list first, plus a Spanish version for the Valencia store.\n- Send invites three weeks ahead, with a reminder two days before." },
  { say: ["Priya Raman", "Okay, let's wrap the livestream item. Anything else?"] },
  { say: ["Diego Alvarez", "Just a reminder that we still haven't decided whether we sell on the night or only take pre-orders."] },
  { say: ["Priya Raman", "Good catch. Let's put it on next week's agenda."] },
  { item: { id: "a-live-4", text: "Decide whether we sell at the event or only take pre-orders", owner: "Diego Alvarez", due: "Next sync", done: false, source: "lumi", edited: false } },
  {
    search: {
      asker: "Lena Fischer",
      line: "Hey Lumi, can we bring our own caterer to Riverside Hall?",
      question: "Can we bring our own caterer to Riverside Hall?",
      query: "riverside hall outside caterers",
      answer: "Riverside Hall has its own catering team, and outside caterers are allowed if they are on the hall's approved list [1].",
      offline: "I didn't search the web for this. Many halls like this one have their own caterer, so please check with Riverside Hall before booking anyone.",
      sources: [{ index: 1, title: "Riverside Hall: food and drink", url: "https://riversidehall.example/catering", domain: "riversidehall.example", snippet: "Our own team caters every event. Outside caterers are welcome if they are on our approved list.", score: 0.88, engine: "bing" }],
    },
  },
  { artifact: { kind: "doc", request: "draft an agenda for next week's sync", by: "Priya Raman", line: "Lumi, draft an agenda for next week's sync." } },
  { say: ["Sam Okafor", "Let me share the guest list numbers."] },
  { screen: { by: "Lena Fischer", line: "Lumi, what's on the screen?", text: "A spreadsheet titled “Launch guest list” with a bar chart: 150 invited, 96 confirmed and 21 declined so far. A table below lists the press contacts still to call." } },
  { approval: { tool: "create_board", by: "Diego Alvarez", request: "ideas for the launch checklist", line: "Lumi, put ideas for the launch checklist on a whiteboard." } },
  { notice: "muted_by_host" },
];
let scriptAt = 0;

function liveTick() {
  const d = db().details.get(LIVE_ID);
  if (!d || !isActive(d.meeting.status)) return;
  const step = SCRIPT[scriptAt % SCRIPT.length];
  scriptAt++;
  if ("say" in step) {
    const [speaker, text, extra] = step.say;
    recordActivity(LIVE_ID, { agent: "listening", action: "Speech detected", detail: `${speaker} · ${(2 + text.length / 18).toFixed(1)} s of audio`, duration_ms: Math.round((2 + text.length / 18) * 1000) });
    streamSegment(d, speaker, text, extra);
  } else if ("ask" in step) {
    streamSegment(d, step.ask.asked_by, step.line);
    later(900, () => answerFlow(d, step.ask, { voice: false }));
  } else if ("notes" in step) {
    // A person edited the notes: Lumi leaves them alone until someone hands them back.
    if (!d.notes_locked) {
      d.notes = step.notes;
      d.meeting.notes = step.notes;
      emit({ type: "notes", meeting_id: LIVE_ID, data: { notes: step.notes, locked: false } });
      recordActivity(LIVE_ID, { agent: "summary", action: "Updated running notes", detail: "5 bullets", duration_ms: 2100 });
    } else recordActivity(LIVE_ID, { agent: "summary", action: "Left the notes as you wrote them", detail: "notes are locked", duration_ms: 3, status: "skipped" });
  } else if ("item" in step) {
    const cur = d.action_items ?? [];
    if (!cur.some((i) => i.id === step.item.id)) {
      setItems(d, [...cur, { ...step.item }]);
      recordActivity(LIVE_ID, { agent: "summary", action: "Added an action item", detail: step.item.text, duration_ms: 900 });
    }
  } else if ("search" in step) {
    streamSegment(d, step.search.asker, step.search.line);
    later(900, () => searchFlow(d, step.search));
  } else if ("screen" in step) {
    streamSegment(d, step.screen.by, step.screen.line);
    later(1200, () => describeScreen(d, step.screen.text, step.screen.by));
  } else if ("approval" in step) {
    if (scriptAt <= SCRIPT.length) {
      streamSegment(d, step.approval.by, step.approval.line);
      later(900, () => askToolApproval(d, step.approval.tool, step.approval.by, step.approval.request));
    }
  } else if ("notice" in step) {
    if (scriptAt <= SCRIPT.length) emit({ type: step.notice, meeting_id: d.meeting.id, data: {} });
  } else if (scriptAt <= SCRIPT.length) {
    // Draft a doc once per session (not on every loop of the script).
    const a = step.artifact;
    streamSegment(d, a.by, a.line);
    later(900, () => startArtifact(d, a.kind, a.request, a.by));
  }
  later(scriptAt % SCRIPT.length === 0 ? 25000 : demoConfig.tick, liveTick);
}


// --- v3: action items, tool approvals, docs and whiteboards

function setItems(d: MeetingDetail, items: WorkItem[]) {
  d.action_items = items;
  d.meeting.action_items = items;
  emit({ type: "action_items", meeting_id: d.meeting.id, data: { items: structuredClone(items) } });
}

/** Whether Lumi may post in the call (live, in the meeting, and no outside guests in notes-only mode). */
function mayPost(d: MeetingDetail): boolean {
  const notesOnly = (d.meeting.guests?.length ?? 0) > 0 && (d.meeting.guest_mode ?? "notes_only") === "notes_only";
  return d.meeting.status === "in_meeting" && d.meeting.chat_replies && d.meeting.response_policy !== "silent" && !notesOnly;
}

function postInCall(d: MeetingDetail, text: string) {
  const seg = addSegment(d, d.meeting.bot_name, text, { source: "assistant" });
  emit({ type: "segment", meeting_id: d.meeting.id, data: seg });
}

const waitingAnswers = new Map<string, (web: boolean) => void>();

/** An answer that needs the web: ask first unless a setting or a grant already says yes (or no). */
function searchFlow(d: MeetingDetail, a: SearchAsk) {
  const tools = db().settings.tools;
  const answer = (web: boolean) =>
    answerFlow(d, {
      channel: "voice",
      asked_by: a.asker,
      question: a.question,
      answer: web ? a.answer : a.offline,
      status: d.meeting.response_policy === "suggest" ? "suggested" : "answered",
      sources: web ? a.sources : [],
      used_search: web,
      grounded: web,
      latency_ms: web ? 1900 : 950,
    }, { voice: d.meeting.voice_replies });
  const grant = d.meeting.tool_grants?.web_search;
  if (tools.web_search === "never" || grant === "deny") return answer(false);
  if (tools.web_search === "allow" || grant === "meeting" || grant === "always") return answer(true);
  const ap: ToolApproval = {
    id: `ta_${nextId()}`,
    meeting_id: d.meeting.id,
    tool: "web_search",
    question: a.question,
    query: a.query,
    asker: a.asker,
    channel: "voice",
    expires_at: iso(Date.now() + tools.approval_timeout_s * 1000),
    status: "pending",
  };
  db().approvals.push(ap);
  waitingAnswers.set(ap.id, answer);
  emit({ type: "tool_approval", meeting_id: d.meeting.id, data: { ...ap } });
  recordActivity(d.meeting.id, { agent: "research", action: "Asked before searching the web", detail: `"${a.question.slice(0, 60)}"`, duration_ms: 2, status: "skipped" });
  if (mayPost(d) && d.meeting.response_policy === "auto") postInCall(d, "I'd need to search the web for that. Waiting for an OK.");
  later(tools.approval_timeout_s * 1000, () => {
    if (db().approvals.some((x) => x.id === ap.id)) resolveApproval(ap.id, "deny");
  });
}

/** v4: "Lumi, what's on the screen?": a description stored as a transcript line (source "screen"). */
function describeScreen(d: MeetingDetail, text: string, by: string): Segment {
  const seg = addSegment(d, "Screen", text, { source: "screen" });
  emit({ type: "segment", meeting_id: d.meeting.id, data: seg });
  emit({ type: "screen_description", meeting_id: d.meeting.id, data: { segment: seg, text, asked_by: by } });
  recordActivity(d.meeting.id, { agent: "context", action: "Described the shared screen", detail: text.slice(0, 60), duration_ms: 2300 });
  return seg;
}

/** v4: someone other than the owner asks for an action: Lumi asks the owner first (tool approval with a kind). */
function askToolApproval(d: MeetingDetail, tool: "create_board" | "create_doc" | "share_recap", by: string, request: string) {
  const grant = d.meeting.tool_grants?.[tool];
  const run = () => {
    if (tool === "share_recap") postInCall(d, recapText(d));
    else startArtifact(d, tool === "create_doc" ? "doc" : "whiteboard", request, by);
  };
  if (grant === "meeting" || grant === "always") return run();
  const ap: ToolApproval = {
    id: `ta_${nextId()}`,
    meeting_id: d.meeting.id,
    tool,
    question: request,
    query: "",
    asker: by,
    channel: "voice",
    expires_at: iso(Date.now() + db().settings.tools.approval_timeout_s * 1000),
    status: "pending",
  };
  db().approvals.push(ap);
  waitingAnswers.set(ap.id, (ok) => ok && run());
  emit({ type: "tool_approval", meeting_id: d.meeting.id, data: { ...ap } });
  later(db().settings.tools.approval_timeout_s * 1000, () => {
    if (db().approvals.some((x) => x.id === ap.id)) resolveApproval(ap.id, "deny");
  });
}

function resolveApproval(id: string, decision: ToolGrant): ToolApproval {
  const list = db().approvals;
  const ap = list.find((x) => x.id === id);
  if (!ap) throw new ApiError(404, "This question was already answered");
  db().approvals = list.filter((x) => x.id !== id);
  const d = db().details.get(ap.meeting_id);
  const tool = ap.tool || "web_search";
  if (d && (decision === "meeting" || decision === "always")) d.meeting.tool_grants = { ...d.meeting.tool_grants, [tool]: decision };
  if (decision === "always" && tool === "web_search") db().settings.tools.web_search = "allow";
  const done = { ...ap, status: "resolved", decision };
  emit({ type: "tool_approval_resolved", meeting_id: ap.meeting_id, data: { id, decision } });
  const run = waitingAnswers.get(id);
  waitingAnswers.delete(id);
  run?.(decision !== "deny");
  return done;
}

function startArtifact(d: MeetingDetail, kind: ArtifactKind, request: string, by: string, title?: string): Artifact {
  const now = iso(Date.now());
  const a: Artifact = {
    id: `art_${Math.random().toString(16).slice(2, 10)}`,
    meeting_id: d.meeting.id,
    kind,
    title: title || (kind === "doc" ? "New doc" : "New whiteboard"),
    status: "drafting",
    request,
    requested_by: by,
    created_at: now,
    updated_at: now,
    version: 1,
    error: "",
    content: kind === "doc" ? { markdown: "" } : { notes: [], groups: [] },
  };
  db().artifacts.unshift(a);
  emit({ type: "artifact", meeting_id: d.meeting.id, data: { artifact: structuredClone(a) } });
  recordActivity(d.meeting.id, { agent: "answer", action: kind === "doc" ? "Drafting a doc" : "Drafting a whiteboard", detail: `"${request.slice(0, 60)}"`, duration_ms: 5 });
  later(demoTimings.draftMs, () => {
    if (!db().artifacts.includes(a)) return;
    const draft = draftFor(kind, request, d);
    Object.assign(a, { status: "ready", title: title || draft.title, content: draft.content, updated_at: iso(Date.now()) });
    emit({ type: "artifact", meeting_id: d.meeting.id, data: { artifact: structuredClone(a) } });
    if (isActive(d.meeting.status) && mayPost(d)) postInCall(d, `I started "${a.title}". It's on this meeting's page in Lumi.`);
  });
  return a;
}

function getArtifact(id: string): Artifact {
  const a = db().artifacts.find((x) => x.id === id);
  if (!a) throw new ApiError(404, "Not found");
  return a;
}

// ------------------------------------------------------------------ helpers

function guessPlatform(url: string): string {
  if (/meet\.google\.com|^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(url.trim())) return "google_meet";
  if (/teams\.(microsoft|live)\.com/i.test(url)) return "teams";
  return "unknown";
}

function get(id: string): MeetingDetail {
  const d = db().details.get(id);
  if (!d) throw new ApiError(404, "Meeting not found");
  return d;
}

function setStatus(d: MeetingDetail, status: Meeting["status"], extra: Partial<Meeting> = {}) {
  d.meeting = { ...d.meeting, status, ...extra };
  d.live = isActive(status);
  emit({ type: "status", meeting_id: d.meeting.id, data: d.meeting });
}

function newMeeting(partial: Partial<Meeting> & Pick<Meeting, "url" | "platform" | "title">): MeetingDetail {
  const id = Math.random().toString(16).slice(2, 10);
  const s = db().settings;
  const meeting: Meeting = {
    id,
    mode: "bot",
    bot_name: s.assistant.bot_name,
    status: "launching",
    status_detail: "Starting a browser",
    language: s.language.spoken_language,
    translate_to: s.language.translate_to,
    response_policy: s.assistant.response_policy,
    voice_replies: s.assistant.voice_replies,
    chat_replies: s.assistant.chat_replies,
    post_translations: s.language.post_translations,
    participants: [],
    created_at: iso(Date.now()),
    started_at: null,
    ended_at: null,
    summary: null,
    notes: "",
    notes_locked: false,
    action_items: [],
    guests: [],
    guest_mode: s.guests.mode,
    tool_grants: {},
    ...partial,
  };
  const d: MeetingDetail = { meeting, segments: [], interactions: [], notes: "", live: true, diagnostics: null, notes_locked: false, action_items: [] };
  db().details.set(id, d);
  later(900, () => setStatus(d, "joining", { status_detail: "Opening the meeting page" }));
  later(2200, () => {
    setStatus(d, "in_meeting", { status_detail: "", started_at: iso(Date.now()), participants: partial.platform?.startsWith("mock") ? ["Alex"] : [] });
    recordActivity(id, { agent: "coordinator", action: "Joined the meeting", detail: `${meeting.bot_name} is listening`, duration_ms: 2200 });
  });
  return d;
}

function demoSummary(d: MeetingDetail): Summary {
  const speakers = [...new Set(d.segments.filter((s) => s.source !== "assistant").map((s) => s.speaker))];
  return {
    title: d.meeting.title,
    overview: `${speakers.length || "No"} participants discussed ${d.interactions.length ? d.interactions.map((i) => i.question.replace(/\?$/, "").toLowerCase()).slice(0, 2).join(" and ") : "the agenda"}. ${d.meeting.bot_name} answered ${d.interactions.length} question${d.interactions.length === 1 ? "" : "s"} with cited sources.`,
    key_points: d.interactions.slice(0, 4).map((i) => i.answer.split(/(?<=\.)\s/)[0].replace(/\s*\[\d+\]/g, "")),
    decisions: d.meeting.id === LIVE_ID ? ["Hold the launch evening at Riverside Hall, standing, for up to 200 guests.", "Approve the catalog proof by the end of the month.", "Stream over the hall's wired connection, not the guest Wi-Fi."] : [],
    action_items: d.meeting.id === LIVE_ID
      ? [
          { owner: "Sam Okafor", task: "Confirm the Riverside Hall booking for the 14th", due: "Friday" },
          { owner: "Lena Fischer", task: "Finish the cover so the proof can go to Pressworks", due: "Friday" },
          { owner: "Diego Alvarez", task: "Decide whether we sell at the event or only take pre-orders", due: "Next sync" },
        ]
      : [],
    open_questions: d.meeting.id === LIVE_ID ? ["Do we sell at the event, or only take pre-orders?"] : [],
    topics: d.meeting.id === LIVE_ID ? ["Venue", "Guest list", "Catalog", "Livestream"] : [],
  };
}

function aggregateSources(meetingId: string | null, limit: number): SourceAggregate[] {
  const map = new Map<string, SourceAggregate>();
  for (const d of db().details.values()) {
    if (meetingId && d.meeting.id !== meetingId) continue;
    for (const it of d.interactions) {
      if (it.status === "dismissed") continue;
      for (const s of it.sources) {
        const cur = map.get(s.url) ?? { url: s.url, title: s.title, domain: s.domain, times_cited: 0, last_cited_at: it.created_at, meetings: [] };
        cur.times_cited += 1;
        if (it.created_at > cur.last_cited_at) cur.last_cited_at = it.created_at;
        if (!cur.meetings.includes(d.meeting.id)) cur.meetings.push(d.meeting.id);
        map.set(s.url, cur);
      }
    }
  }
  // Older history (not in the fixtures) adds a few citations so counts look lived-in.
  const extra: Record<string, number> = { "redis.io": 6, "github.com": 4, "developer.chrome.com": 3, "huggingface.co": 2, "w3.org": 1 };
  return [...map.values()]
    .map((s) => ({ ...s, times_cited: s.times_cited + (meetingId ? 0 : (extra[s.domain] ?? 0)) }))
    .sort((a, b) => b.times_cited - a.times_cited || b.last_cited_at.localeCompare(a.last_cited_at))
    .slice(0, limit);
}

function stats(): Stats {
  const all = [...db().details.values()];
  const days = lastSevenDays(all);
  return {
    meetings_total: 34 + all.length,
    meetings_live: all.filter((d) => isActive(d.meeting.status)).length,
    minutes_transcribed: 1873 + Math.round(all.reduce((a, d) => a + (d.segments.at(-1)?.offset_s ?? 0), 0) / 60),
    questions_answered: 309 + all.reduce((a, d) => a + d.interactions.filter((i) => i.status !== "suggested" && i.status !== "dismissed").length, 0),
    searches: 196 + db().searches.length,
    avg_answer_latency_ms: 2140,
    last_7_days: days,
  };
}

// ------------------------------------------------------------------ router

type Handler = (m: RegExpMatchArray, q: URLSearchParams, body: unknown) => unknown | Promise<unknown>;
const routes: [string, RegExp, Handler][] = [];
const on = (method: string, pattern: string, h: Handler) =>
  routes.push([method, new RegExp(`^${pattern.replace(/:\w+/g, "([^/]+)")}$`), h]);

on("GET", "/api/auth/status", () => ({ auth_required: new URLSearchParams(location.search).get("auth") === "1", password_login: true }));
on("POST", "/api/auth/login", (_m, _q, b) => {
  const pw = (b as { password?: string })?.password ?? "";
  if (pw.length < 3) throw new ApiError(401, "Wrong password");
  return { token: "demo-session-token", expires_at: iso(Date.now() + 7 * 86400000) };
});
on("GET", "/api/config", () => ({ app_name: "Lumi", default_bot_name: db().settings.assistant.bot_name, model: db().settings.models.llm_model, whisper_model: db().settings.models.whisper_model, auth: false }));
on("GET", "/api/health", () => buildHealth([...db().details.values()].filter((d) => isActive(d.meeting.status)).length));
on("GET", "/api/stats", () => stats());

on("GET", "/api/meetings", () => [...db().details.values()].map((d) => d.meeting).sort((a, b) => b.created_at.localeCompare(a.created_at)));
on("GET", "/api/meetings/detect", (_m, q) => {
  const url = q.get("url") ?? "";
  return { url, platform: guessPlatform(url) };
});
on("POST", "/api/meetings/test", (_m, q) => {
  const p = q.get("platform") === "teams" ? "teams" : "meet";
  const d = newMeeting({ url: `${location.origin}/mock/${p}/${Math.random().toString(16).slice(2, 6)}`, platform: `mock_${p}`, title: "Test room", bot_name: q.get("bot_name") || db().settings.assistant.bot_name });
  return d.meeting;
});
on("POST", "/api/meetings", (_m, _q, b) => {
  const body = b as { url: string } & Partial<Meeting>;
  if (!body?.url) throw new ApiError(422, "A meeting link is required");
  const platform = guessPlatform(body.url);
  if (platform === "unknown") throw new ApiError(422, "That doesn't look like a Google Meet or Teams link");
  return newMeeting({ ...body, platform, title: platform === "teams" ? "Teams meeting" : "Google Meet call" }).meeting;
});
on("GET", "/api/meetings/:id", (m) => structuredClone(get(m[1])));
on("DELETE", "/api/meetings/:id", (m) => {
  get(m[1]);
  db().details.delete(m[1]);
  return { deleted: true };
});
on("POST", "/api/meetings/:id/stop", (m) => {
  const d = get(m[1]);
  setStatus(d, "ending", { status_detail: "Writing the summary" });
  later(1600, () => {
    const summary = demoSummary(d);
    setStatus(d, "ended", { status_detail: "", ended_at: iso(Date.now()), summary });
    emit({ type: "summary", meeting_id: d.meeting.id, data: summary });
    recordActivity(d.meeting.id, { agent: "summary", action: "Wrote minutes", detail: `${summary.action_items.length} action items`, duration_ms: 1500 });
  });
  return { stopping: true };
});
on("POST", "/api/meetings/:id/ask", async (m, _q, b) => {
  const d = get(m[1]);
  const question = String((b as { question?: string })?.question ?? "").trim();
  if (!question) throw new ApiError(422, "Question is empty");
  await sleep(900);
  const notes = d.notes || d.segments.slice(-6).map((s) => `${s.speaker}: ${s.text}`).join(" ");
  const it: Interaction = {
    id: nextId() + 7000,
    meeting_id: d.meeting.id,
    created_at: iso(Date.now()),
    channel: "dashboard",
    asked_by: "You",
    question,
    answer: d.interactions.length
      ? `So far the meeting covered ${d.interactions.map((i) => i.question.replace(/\?$/, "").toLowerCase()).slice(0, 2).join(", and ")} [1]. My take: ${notes ? "the open item is whether we sell at the event, which Diego raised." : "nothing is decided yet."}`
      : "Nothing has been discussed yet.",
    status: "answered",
    sources: d.interactions[0]?.sources.slice(0, 1) ?? [],
    used_search: false,
    grounded: true,
    latency_ms: 940,
  };
  d.interactions.push(it);
  emit({ type: "interaction", meeting_id: d.meeting.id, data: it });
  recordActivity(d.meeting.id, { agent: "answer", action: "Answered a private question", detail: `"${question.slice(0, 60)}"`, duration_ms: 940 });
  const r: AskResult = { answer: it.answer, sources: it.sources, used_search: false, latency_ms: 940, action: "answer", interaction: it };
  return r;
});
on("POST", "/api/meetings/:id/simulate", (m, _q, b) => {
  const d = get(m[1]);
  const body = (b ?? {}) as { say?: string; chat?: string; sender?: string };
  const sender = body.sender || "Alex";
  const text = (body.say ?? body.chat ?? "").trim();
  if (!text) throw new ApiError(422, "Nothing to say");
  later(700, () => {
    if (body.chat !== undefined) streamSegment(d, sender, text, { source: "chat" });
    else {
      recordActivity(d.meeting.id, { agent: "listening", action: "Speech detected", detail: `${sender} · ${(1 + text.length / 16).toFixed(1)} s of audio`, duration_ms: 1500 });
      streamSegment(d, sender, text);
    }
    const name = d.meeting.bot_name.toLowerCase();
    if (text.toLowerCase().includes(name) || text.startsWith("/")) {
      const q = text.replace(new RegExp(`^(hey|ok|hi)?\\s*@?${name}[,:]?\\s*`, "i"), "");
      const paris = /capital of france/i.test(q);
      answerFlow(d, {
        channel: body.chat !== undefined ? "chat" : "voice",
        asked_by: sender,
        question: q.charAt(0).toUpperCase() + q.slice(1),
        answer: paris
          ? "Paris is the capital and largest city of France [1]. About 2.1 million people live in the city proper [1]."
          : "Here is what I found: the top results agree on the main point [1], and a second guide adds the details [2]. My take: start with the simple option and adjust once you've tried it.",
        status: d.meeting.response_policy === "suggest" ? "suggested" : "answered",
        sources: paris ? src(["paris"], [0.97]) : src(["eventPlanning", "invitations"]),
        used_search: true,
        grounded: true,
        latency_ms: 1380,
      }, { voice: d.meeting.voice_replies });
    }
  });
  return { ok: true };
});
on("POST", "/api/meetings/:id/summary", (m) => {
  const d = get(m[1]);
  const summary = d.meeting.summary ? { ...d.meeting.summary } : demoSummary(d);
  d.meeting = { ...d.meeting, summary };
  emit({ type: "summary", meeting_id: d.meeting.id, data: summary });
  recordActivity(d.meeting.id, { agent: "summary", action: "Regenerated minutes", detail: "on request", duration_ms: 3100 });
  return summary;
});
on("GET", "/api/meetings/:id/export", (m, q) => {
  const { body, type } = exportMeeting(get(m[1]), (q.get("format") ?? "md") as ExportFormat);
  return new Blob([body], { type });
});
function decide(m: RegExpMatchArray, status: Interaction["status"], b?: { chat?: boolean; voice?: boolean }) {
  const d = get(m[1]);
  const it = d.interactions.find((i) => String(i.id) === m[2]);
  if (!it) throw new ApiError(404, "Interaction not found");
  it.status = status;
  emit({ type: "interaction", meeting_id: d.meeting.id, data: { ...it } });
  if (status === "approved") {
    const how = [b?.chat && "chat", b?.voice && "voice"].filter(Boolean).join(" and ") || "chat";
    recordActivity(d.meeting.id, { agent: "coordinator", action: "Suggestion approved", detail: `posting via ${how}`, duration_ms: 3 });
    if (b?.chat !== false) {
      const seg = addSegment(d, d.meeting.bot_name, it.answer.replace(/\s*\[\d+\]/g, ""), { source: "assistant" });
      emit({ type: "segment", meeting_id: d.meeting.id, data: seg });
    }
    if (b?.voice) emit({ type: "speaking", meeting_id: d.meeting.id, data: { text: it.answer, duration_s: 5 } });
  } else recordActivity(d.meeting.id, { agent: "coordinator", action: "Suggestion dismissed", detail: `"${it.question.slice(0, 50)}"`, duration_ms: 1, status: "skipped" });
  return { ...it };
}
on("POST", "/api/meetings/:id/interactions/:iid/approve", (m, _q, b) => decide(m, "approved", b as { chat?: boolean; voice?: boolean }));
on("POST", "/api/meetings/:id/interactions/:iid/dismiss", (m) => decide(m, "dismissed"));
on("DELETE", "/api/meetings/:id/memory", (m) => {
  const d = get(m[1]);
  d.notes = "";
  emit({ type: "notes", meeting_id: d.meeting.id, data: { notes: "" } });
  return { deleted: true };
});
on("DELETE", "/api/data", (_m, q) => {
  if (q.get("confirm") !== "true") throw new ApiError(400, "confirm=true is required");
  const n = db().details.size;
  db().details.clear();
  db().searches = [];
  db().activity = [];
  return { deleted_meetings: n };
});

on("GET", "/api/settings", () => structuredClone(db().settings));
on("PUT", "/api/settings", (_m, _q, b) => {
  db().settings = deepMerge(db().settings, b as SettingsPatch);
  return structuredClone(db().settings);
});
on("GET", "/api/models", () => {
  const s = db().settings.models;
  const models = db().models;
  return { ...models, llm: { ...models.llm, current: s.llm_model }, embedding: { current: s.embedding_model }, whisper: { ...models.whisper, current: s.whisper_model }, tts: { ...models.tts, current: s.tts_backend } };
});
on("POST", "/api/models/pull", (_m, _q, b) => {
  const name = String((b as { name?: string })?.name ?? "").trim();
  if (!name) throw new ApiError(422, "Model name is required");
  const total = 2_400_000_000 + (name.length % 5) * 400_000_000;
  const steps = 14;
  emit({ type: "model_pull", meeting_id: "", data: { name, status: "pulling manifest", completed: 0, total: 0 } });
  for (let i = 1; i <= steps; i++)
    later(400 + i * 350, () => emit({ type: "model_pull", meeting_id: "", data: { name, status: i === steps ? "verifying sha256 digest" : `pulling ${name}`, completed: Math.round((total * i) / steps), total } }));
  later(400 + (steps + 2) * 350, () => {
    if (!db().models.llm.available.some((x) => x.name === name)) db().models.llm.available.push({ name, size: total, modified_at: iso(Date.now()) });
    emit({ type: "model_pull", meeting_id: "", data: { name, status: "success", completed: total, total } });
  });
  return { started: true };
});

// ------------------------------------------------------------------ companion (v2)

function reportDetection(d: Detection): Detection {
  const ten = 10 * 60_000;
  const dup = db().detections.find((x) => (d.url ? x.url === d.url : x.title === d.title && x.app === d.app) && Date.now() - Date.parse(x.created_at ?? "") < ten);
  if (dup) return dup;
  db().detections.unshift(d);
  emit({ type: "meeting_detected", meeting_id: "", data: { ...d } });
  return d;
}

function updateDetection(d: Detection, patch: Partial<Detection>): Detection {
  Object.assign(d, patch);
  emit({ type: "detection_updated", meeting_id: "", data: { ...d } });
  return d;
}

on("GET", "/api/companion/detections", (_m, q) => {
  const list = db().detections;
  return structuredClone(q.get("active") === "true" ? list.filter((d) => isPending(d)) : list);
});
on("POST", "/api/companion/detections", (_m, _q, b) => {
  const body = (b ?? {}) as Partial<Detection> & { source?: Detection["source"] };
  const app = body.app ?? "other";
  const onCalendar = body.source === "calendar";
  const { decision, reason } = decideJoin(db().settings.companion, app, { onCalendar });
  const now = Date.now();
  const d: Detection = {
    id: `det-${Math.random().toString(16).slice(2, 6)}`,
    app,
    source: body.source ?? "desktop",
    title: body.title ?? "",
    url: body.url ?? "",
    decision,
    reason,
    created_at: iso(now),
    expires_at: iso(now + db().settings.companion.ask_timeout_s * 1000),
    status: decision === "ask" ? "pending" : decision === "ignore" ? "declined" : "joined",
    meeting_id: null,
  };
  return structuredClone(reportDetection(d));
});
on("POST", "/api/companion/detections/:id/respond", (m, _q, b) => {
  const d = db().detections.find((x) => x.id === m[1]);
  if (!d) throw new ApiError(404, "Detection not found");
  const body = (b ?? {}) as DetectionResponse;
  const c = db().settings.companion;
  const result: DetectionResult = { detection: d };
  const join = (mode = body.mode ?? c.join_mode) => {
    // "auto" (v3 default) joins as a visible participant when the link is Google Meet or Teams.
    const bot = (mode === "participant_bot" || mode === "auto") && !!d.url && (d.app === "google_meet" || d.app === "teams");
    const meeting = newMeeting({ url: d.url || "", platform: d.app === "teams" ? "teams" : d.app === "google_meet" ? "google_meet" : "unknown", title: d.title || "Meeting", mode: bot ? "bot" : "local", response_policy: d.decision === "quiet" ? "silent" : c.join_policy === "quiet" ? "silent" : db().settings.assistant.response_policy });
    result.meeting = meeting.meeting;
    if (!bot) result.stream_url = `/api/extension/sessions/${meeting.meeting.id}/stream`;
    updateDetection(d, { status: "joined", meeting_id: meeting.meeting.id });
  };
  switch (body.action) {
    case "join":
      join();
      break;
    case "always_app":
      c.apps[d.app as keyof typeof c.apps] = "auto";
      join();
      break;
    case "never_app":
      c.apps[d.app as keyof typeof c.apps] = "never";
      updateDetection(d, { status: "declined" });
      break;
    case "snooze":
      c.snooze_until = iso(Date.now() + (body.snooze_minutes ?? 60) * 60_000);
      updateDetection(d, { status: "snoozed" });
      break;
    case "decline":
      updateDetection(d, { status: "declined" });
      break;
    default:
      throw new ApiError(422, "Unknown action");
  }
  return structuredClone(result);
});

// ------------------------------------------------------------------ first-run setup (v2)

let setupRunning = false;
const setupTimers = new Set<ReturnType<typeof setTimeout>>();
const setupLater = (ms: number, fn: () => void) => {
  const t = later(ms, () => {
    setupTimers.delete(t);
    fn();
  });
  setupTimers.add(t);
};
on("GET", "/api/setup/status", () => structuredClone(db().setup));

// support (Help page): the demo has no crashes, and "Report a problem" shows made-up computer details
on("GET", "/api/support/crash-reports", () => ({ preference: db().settings.privacy.crash_reports ?? "not_asked", ask: false, offer: false, reports: [] }));
on("DELETE", "/api/support/crash-reports", () => ({ deleted: 0 }));
on("GET", "/api/support/about", () => {
  const text = "- Lumi 1.0.0, engine 2.0.0\n- Demo\n- Desktop app; first setup done";
  return { app_version: "1.0.0", engine_version: "2.0.0", os: "Demo", os_version: "", arch: "", desktop: false, text,
    issue_url: `https://github.com/Lohit-Swarna/lumi/issues/new?${new URLSearchParams({ template: "bug_report.yml", version: "1.0.0", computer: text })}` };
});
on("POST", "/api/setup/install", (_m, _q, b) => {
  const body = (b ?? {}) as { components?: string[]; profile?: SetupProfile };
  const st = db().setup;
  if (body.profile && body.profile !== st.profile) db().setup = { ...buildSetup(false, body.profile) };
  if (setupRunning) return { started: true };
  setupRunning = true;
  const todo = db().setup.components.filter((c) => c.status !== "ready" && (!body.components || body.components.includes(String(c.id))));
  for (const c of todo) {
    c.status = "queued";
    c.error = undefined;
    emit({ type: "setup_progress", meeting_id: "", data: { ...c } });
  }
  let t = 300;
  for (const c of todo) {
    const steps = Math.max(3, Math.min(9, Math.round(c.size_bytes / 300_000_000)));
    for (let i = 1; i <= steps; i++) {
      setupLater(t, () => {
        c.status = "downloading";
        c.downloaded_bytes = Math.round((c.size_bytes * i) / steps);
        emit({ type: "setup_progress", meeting_id: "", data: { ...c } });
      });
      t += demoTimings.setupStepMs;
    }
    setupLater(t, () => {
      c.status = "verifying";
      emit({ type: "setup_progress", meeting_id: "", data: { ...c } });
    });
    t += demoTimings.setupStepMs;
    setupLater(t, () => {
      c.status = "ready";
      emit({ type: "setup_progress", meeting_id: "", data: { ...c } });
    });
    t += 100;
  }
  setupLater(t + 200, () => {
    setupRunning = false;
    db().setup.ready = db().setup.components.every((c) => c.status === "ready");
    emit({ type: "setup_done", meeting_id: "", data: { ready: db().setup.ready } });
  });
  return { started: true };
});
on("POST", "/api/setup/cancel", () => {
  for (const t of setupTimers) {
    clearTimeout(t);
    timers.delete(t);
  }
  setupTimers.clear();
  setupRunning = false;
  for (const c of db().setup.components)
    if (c.status !== "ready") {
      c.status = "missing";
      emit({ type: "setup_progress", meeting_id: "", data: { ...c } });
    }
  return { cancelled: true };
});

const byMeeting = <T extends { meeting_id: string | null }>(list: T[], q: URLSearchParams, dflt: number) => {
  const mid = q.get("meeting_id");
  const limit = Number(q.get("limit") ?? dflt);
  return (mid ? list.filter((x) => x.meeting_id === mid) : list).slice(0, limit);
};
on("GET", "/api/searches", (_m, q) => byMeeting(db().searches, q, 50));
on("GET", "/api/activity", (_m, q) => byMeeting(db().activity, q, 100));
on("GET", "/api/sources", (_m, q) => aggregateSources(q.get("meeting_id"), Number(q.get("limit") ?? 100)));

on("POST", "/api/assistant/ask", async (_m, _q, b) => {
  await sleep(800);
  const question = String((b as { question?: string })?.question ?? "");
  const r: AskResult = {
    answer: /capital of france/i.test(question) ? "Paris is the capital and largest city of France [1]." : "The guide covers this directly [1]. My take: try the simple option first.",
    sources: /capital of france/i.test(question) ? src(["paris"]) : src(["eventPlanning"]),
    used_search: true,
    latency_ms: 1180,
    action: "search",
  };
  return r;
});
on("POST", "/api/assistant/translate", (_m, _q, b) => ({ translation: `[${(b as { target?: string })?.target ?? "?"}] ${(b as { text?: string })?.text ?? ""}` }));
on("POST", "/api/assistant/speak", () => new Blob([], { type: "audio/wav" }));
on("POST", "/api/assistant/transcribe", () => ({ text: "This is a demo transcription of your file.", language: "en", seconds: 4.2, latency_ms: 610 }));


// ------------------------------------------------------------------ v3: notes, action items, recap

on("PUT", "/api/meetings/:id/notes", (m, _q, b) => {
  const d = get(m[1]);
  const notes = String((b as { notes?: string })?.notes ?? "");
  d.notes = notes;
  d.notes_locked = true;
  d.meeting = { ...d.meeting, notes, notes_locked: true };
  emit({ type: "notes", meeting_id: d.meeting.id, data: { notes, locked: true } });
  return structuredClone(d.meeting);
});
on("POST", "/api/meetings/:id/notes/unlock", (m) => {
  const d = get(m[1]);
  d.notes_locked = false;
  d.meeting = { ...d.meeting, notes_locked: false };
  emit({ type: "notes", meeting_id: d.meeting.id, data: { notes: d.notes, locked: false } });
  return structuredClone(d.meeting);
});
on("PUT", "/api/meetings/:id/action-items", (m, _q, b) => {
  const d = get(m[1]);
  const before = new Map((d.action_items ?? []).map((i) => [i.id, i]));
  const items = normalizeItems((b as { items?: Partial<WorkItem>[] })?.items).map((i) => {
    const old = before.get(i.id);
    const changed = old && (old.text !== i.text || old.owner !== i.owner || old.due !== i.due);
    return old?.source === "lumi" && changed ? { ...i, edited: true } : i;
  });
  setItems(d, items);
  return { items: structuredClone(items) };
});
on("POST", "/api/meetings/:id/recap", (m, _q, b) => {
  const d = get(m[1]);
  const text = recapText(d);
  const posted = !!(b as { post?: boolean })?.post && mayPost(d);
  if (posted) {
    postInCall(d, text);
    recordActivity(d.meeting.id, { agent: "summary", action: "Shared a recap in the call", detail: `${(d.action_items ?? []).length} action items`, duration_ms: 1200 });
  }
  return { text, posted };
});

// ------------------------------------------------------------------ v3: docs and whiteboards

on("GET", "/api/meetings/:id/artifacts", (m) => {
  get(m[1]);
  return { artifacts: structuredClone(db().artifacts.filter((a) => a.meeting_id === m[1]).sort((a, b) => b.created_at.localeCompare(a.created_at))) };
});
on("POST", "/api/meetings/:id/artifacts", (m, _q, b) => {
  const d = get(m[1]);
  const body = (b ?? {}) as { kind?: ArtifactKind; request?: string; title?: string };
  if (body.kind !== "doc" && body.kind !== "whiteboard") throw new ApiError(422, "kind must be doc or whiteboard");
  if (!body.request?.trim()) throw new ApiError(422, "Say what to draft");
  return structuredClone(startArtifact(d, body.kind, body.request.trim(), "You", body.title?.trim()));
});
on("GET", "/api/artifacts/:aid", (m) => structuredClone(getArtifact(m[1])));
on("PUT", "/api/artifacts/:aid", (m, _q, b) => {
  const a = getArtifact(m[1]);
  const body = (b ?? {}) as { title?: string; content?: Artifact["content"]; version?: number };
  if (body.version !== a.version) throw new ApiError(409, "Someone changed this in the meantime.", { current: structuredClone(a) });
  if (body.title !== undefined) a.title = body.title;
  if (body.content !== undefined) a.content = structuredClone(body.content);
  a.version += 1;
  a.updated_at = iso(Date.now());
  a.status = "ready";
  emit({ type: "artifact", meeting_id: a.meeting_id, data: { artifact: structuredClone(a) } });
  return structuredClone(a);
});
on("DELETE", "/api/artifacts/:aid", (m) => {
  getArtifact(m[1]);
  db().artifacts = db().artifacts.filter((x) => x.id !== m[1]);
  return undefined;
});
on("POST", "/api/artifacts/:aid/revise", (m, _q, b) => {
  const a = getArtifact(m[1]);
  const req = String((b as { request?: string })?.request ?? "").trim();
  if (!req) throw new ApiError(422, "Say what to change");
  a.status = "drafting";
  a.updated_at = iso(Date.now());
  emit({ type: "artifact", meeting_id: a.meeting_id, data: { artifact: structuredClone(a) } });
  later(demoTimings.draftMs, () => {
    if (!db().artifacts.includes(a)) return;
    a.content = reviseContent(a, req);
    a.status = "ready";
    a.version += 1;
    a.updated_at = iso(Date.now());
    emit({ type: "artifact", meeting_id: a.meeting_id, data: { artifact: structuredClone(a) } });
  });
  return structuredClone(a);
});

// ------------------------------------------------------------------ v3: tool approvals, memory, calendar

on("GET", "/api/meetings/:id/tool-approvals", (m) => structuredClone(db().approvals.filter((a) => a.meeting_id === m[1])));
on("POST", "/api/meetings/:id/tool-approvals/:aid", (_m, _q, b) => {
  const decision = (b as { decision?: ToolGrant })?.decision;
  if (!decision || !["once", "meeting", "always", "deny"].includes(decision)) throw new ApiError(422, "Unknown decision");
  return { approval: resolveApproval(decodeURIComponent(_m[2]), decision) };
});
on("GET", "/api/account", () => structuredClone(DEMO_ACCOUNT));
on("GET", "/api/search", (_m, q) => ({ results: demoSearch([...db().details.values()], db().artifacts, q.get("q") ?? "", Number(q.get("limit")) || 50) }));
on("GET", "/api/meetings/:id/recap-email", (m) => demoRecapEmail(get(m[1])));
on("GET", "/api/sharing/connections", () => ({ connections: demoShareConnections() }));
on("PUT", "/api/sharing/connections/:provider", () => demoConnectShare());
on("POST", "/api/sharing/connections/:provider/test", () => ({ ok: false, message: "The demo can't connect to other apps." }));
on("POST", "/api/meetings/:id/share/preview", (m, _q, b) => demoSharePreview(get(m[1]), ((b ?? {}) as { target?: ShareTarget }).target ?? "markdown"));
on("POST", "/api/meetings/:id/share", () => demoConnectShare());
on("GET", "/api/meetings/:id/shares", () => ({ shares: [] }));
on("POST", "/api/meetings/:id/screen", (m) => {
  const d = get(m[1]);
  const seg = describeScreen(d, "A shared slide with a bar chart and three bullet points.", "You");
  return { description: seg.text, segment: seg };
});
on("POST", "/api/memory/ask", async (_m, _q, b) => {
  const body = (b ?? {}) as { question?: string; meeting_ids?: string[]; days?: number };
  if (!body.question?.trim()) throw new ApiError(422, "Ask a question");
  await sleep(500);
  return memoryAnswer(body.question, [...db().details.values()], body);
});
on("GET", "/api/companion/calendar", () => {
  const choices = db().settings.companion.event_choices ?? {};
  const team = db().settings.guests.team_domains;
  const upcoming = db().calendar.map((e) => ({
    ...e,
    has_guests: team.length ? (e.attendees ?? []).some((a) => !team.includes(a.split("@")[1] ?? "")) : false,
    lumi: (choices[e.key] ?? "auto") as EventChoice,
  }));
  const fetched = iso(Date.now() - 4 * 60_000);
  return { calendars: db().settings.companion.calendar_ics_urls.map((u, i) => ({ index: i, host: new URL(u).hostname, ok: true, fetched_at: fetched })), events: upcoming.length, upcoming };
});
on("PUT", "/api/companion/calendar/events/:key", (m, _q, b) => {
  const key = decodeURIComponent(m[1]);
  const lumi = (b as { lumi?: EventChoice })?.lumi;
  if (lumi !== "auto" && lumi !== "join" && lumi !== "skip") throw new ApiError(422, "lumi must be auto, join or skip");
  if (!db().calendar.some((e) => e.key === key)) throw new ApiError(404, "No such event");
  const c = db().settings.companion;
  const next = { ...(c.event_choices ?? {}) };
  if (lumi === "auto") delete next[key];
  else next[key] = lumi;
  c.event_choices = next;
  return { key, lumi };
});

export async function demoRequest(method: string, path: string, body?: unknown): Promise<unknown> {
  const url = new URL(path, "http://demo.local");
  for (const [m, re, h] of routes) {
    if (m !== method) continue;
    const match = url.pathname.match(re);
    if (!match) continue;
    if (demoConfig.latency) await sleep(demoConfig.latency * (0.6 + Math.random() * 0.8));
    return h(match, url.searchParams, body);
  }
  throw new ApiError(404, `Demo server has no route for ${method} ${url.pathname}`);
}

// ------------------------------------------------------------------ phone reading (Settings › Phone)
const demoPhone = {
  available: true, reason: "", enabled: true, running: true, port: 8766, urls: ["http://192.168.1.24:8766/"], error: "", page_ready: true,
  devices: [{ id: "ph_demo", name: "Android phone · Chrome", paired_at: iso(Date.now() - 3 * 86400000), last_seen: iso(Date.now() - 2 * 3600000) }],
};
on("GET", "/api/phone", () => demoPhone);
on("PUT", "/api/phone", (_m, _q, b) => Object.assign(demoPhone, { enabled: !!(b as { enabled?: boolean })?.enabled, running: !!(b as { enabled?: boolean })?.enabled }));
on("POST", "/api/phone/pairings", () => {
  // A picture of a code, not a working one: demo mode has no phone listener.
  const n = 29;
  const qr = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => {
    const finder = (cx: number, cy: number) => x >= cx && x < cx + 7 && y >= cy && y < cy + 7 && (x === cx || x === cx + 6 || y === cy || y === cy + 6 || (x >= cx + 2 && x <= cx + 4 && y >= cy + 2 && y <= cy + 4));
    if ((x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8)) return finder(0, 0) || finder(n - 7, 0) || finder(0, n - 7) ? "1" : "0";
    return (x * 7 + y * 13 + x * y) % 3 === 0 ? "1" : "0";
  }).join(""));
  return { url: "http://192.168.1.24:8766/#p=demo", urls: [], expires_in: 300, qr };
});
on("DELETE", "/api/phone/devices/:id", (m) => Object.assign(demoPhone, { devices: demoPhone.devices.filter((d) => d.id !== m[1]) }));
on("DELETE", "/api/phone/devices", () => Object.assign(demoPhone, { devices: [] }));

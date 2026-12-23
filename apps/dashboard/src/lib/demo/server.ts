/**
 * In-browser fake of the Lumi API for demo mode. It answers every contract endpoint from fixtures,
 * keeps changes in memory for the session, and simulates a live meeting event stream.
 */
import { decide as decideJoin, isPending } from "../companion";
import { exportMeeting } from "../exporters";
import { isActive } from "../format";
import { deepMerge } from "../settings";
import type {
  Activity,
  AskResult,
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
  SourceAggregate,
  Stats,
  Summary,
} from "../types";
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
}

let state: DemoState | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();

function db(): DemoState {
  if (state) return state;
  const details = buildFixtures().map(buildDetail);
  state = {
    details: new Map(details.map((d) => [d.meeting.id, d])),
    searches: buildSearches(details),
    activity: buildActivity(details),
    settings: demoSettings(),
    models: buildModels(),
    detections: buildDetections(),
    setup: buildSetup(!demoFlag("setup")),
    seq: 1,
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
  s.companion.calendar_ics_urls = ["https://calendar.google.com/calendar/ical/priya.raman%40northwind.example/private-5f2c9a/basic.ics"];
  s.companion.apps.slack = "never";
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
}

export const demoTimings = { incomingDetectionMs: 6000, setupStepMs: 450 };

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

type ScriptStep =
  | { say: [string, string, Partial<Segment>?] }
  | { ask: Omit<Interaction, "id" | "meeting_id" | "created_at">; line: string }
  | { notes: string };

const SCRIPT: ScriptStep[] = [
  { say: ["Lena Fischer", "I'd rather not keep a recorder tab open. People close it by accident."] },
  { say: ["Priya Raman", "Agreed. Sam, how's the consent banner coming along?"] },
  { say: ["Sam Okafor", "Copy is done. It posts a notice in chat as soon as the assistant starts listening."] },
  { say: ["Diego Alvarez", "Y en alemán para la oficina de Múnich, ¿verdad?", { language: "es", translation: "And in German for the Munich office, right?" }] },
  { say: ["Priya Raman", "Yes, the summary language setting covers that."] },
  {
    line: "Hey Lumi, what's a good default silence timeout for voice activity detection?",
    ask: {
      channel: "voice",
      asked_by: "Sam Okafor",
      question: "What's a good default silence timeout for voice activity detection?",
      answer:
        "Silero VAD's reference pipeline closes a speech segment after about 500 to 1000 ms of silence [1]. Shorter timeouts split sentences at natural pauses, while longer ones add delay before transcription starts [1]. My take: 700 ms is a good default for meetings; raise it to 1000 ms for slow, deliberate speakers.",
      status: "suggested",
      sources: [{ index: 1, title: "snakers4/silero-vad: pre-trained enterprise-grade voice activity detector", url: "https://github.com/snakers4/silero-vad", domain: "github.com", snippet: "min_silence_duration_ms: in the end of each speech chunk wait for this long before separating it.", score: 0.9, engine: "google" }],
      used_search: true,
      grounded: true,
      latency_ms: 1720,
    },
  },
  { say: ["Lena Fischer", "Seven hundred milliseconds sounds right. Shorter cuts people off mid-sentence."] },
  { notes: "- Vector search: pgvector HNSW looks like the default for 2M chunks; Sam benchmarks next week.\n- Live events: Redis Streams over pub/sub so consumers can resume.\n- Extension: tabCapture + offscreen document, no visible recorder tab.\n- Consent banner copy is done; German summaries for the Munich office.\n- VAD silence timeout: keep 700 ms." },
  { say: ["Priya Raman", "Okay, let's wrap the extension item. Anything else?"] },
  { say: ["Diego Alvarez", "Just a reminder that retention defaults to keep forever. We should change that before launch."] },
  { say: ["Priya Raman", "Good catch. Let's put it on next week's agenda."] },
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
  } else {
    d.notes = step.notes;
    emit({ type: "notes", meeting_id: LIVE_ID, data: { notes: step.notes } });
    recordActivity(LIVE_ID, { agent: "summary", action: "Updated running notes", detail: "5 bullets", duration_ms: 2100 });
  }
  later(scriptAt % SCRIPT.length === 0 ? 25000 : demoConfig.tick, liveTick);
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
    ...partial,
  };
  const d: MeetingDetail = { meeting, segments: [], interactions: [], notes: "", live: true, diagnostics: null };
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
    decisions: d.meeting.id === LIVE_ID ? ["Use HNSW indexes for transcript embeddings.", "Move live events to Redis Streams next sprint.", "Keep the VAD silence timeout at 700 ms."] : [],
    action_items: d.meeting.id === LIVE_ID
      ? [
          { owner: "Sam Okafor", task: "Benchmark HNSW with m=16, ef_construction=64", due: "Next week" },
          { owner: "Lena Fischer", task: "Prototype tab audio capture with an offscreen document", due: "Friday" },
          { owner: "Diego Alvarez", task: "Propose a default retention period", due: "Next sync" },
        ]
      : [],
    open_questions: d.meeting.id === LIVE_ID ? ["What should the default retention period be?"] : [],
    topics: d.meeting.id === LIVE_ID ? ["Vector search", "Event bus", "Chrome extension", "Privacy"] : [],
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
      ? `So far the meeting covered ${d.interactions.map((i) => i.question.replace(/\?$/, "").toLowerCase()).slice(0, 2).join(", and ")} [1]. My take: ${notes ? "the open item is the default retention period, which Diego raised." : "nothing is decided yet."}`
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
          : "Here is what I found: the top results agree on the main point [1], and the documentation adds the details [2]. My take: start with the documented default and adjust after measuring.",
        status: d.meeting.response_policy === "suggest" ? "suggested" : "answered",
        sources: paris ? src(["paris"], [0.97]) : src(["searxng", "p95"]),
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
    const bot = mode === "participant_bot" && !!d.url && (d.app === "google_meet" || d.app === "teams");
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
    answer: /capital of france/i.test(question) ? "Paris is the capital and largest city of France [1]." : "The documentation covers this directly [1]. My take: try the default first.",
    sources: /capital of france/i.test(question) ? src(["paris"]) : src(["searxng"]),
    used_search: true,
    latency_ms: 1180,
    action: "search",
  };
  return r;
});
on("POST", "/api/assistant/translate", (_m, _q, b) => ({ translation: `[${(b as { target?: string })?.target ?? "?"}] ${(b as { text?: string })?.text ?? ""}` }));
on("POST", "/api/assistant/speak", () => new Blob([], { type: "audio/wav" }));
on("POST", "/api/assistant/transcribe", () => ({ text: "This is a demo transcription of your file.", language: "en", seconds: 4.2, latency_ms: 610 }));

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

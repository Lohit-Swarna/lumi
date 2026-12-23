/**
 * Scripted, deterministic demo of one meeting. Nothing here touches the microphone or the network:
 * a script is a list of timed events, and the visible state at time t is a pure fold of every event
 * at or before t (see `stateAt`). That keeps play, pause, seek and restart trivial and testable.
 */

export type StageId = "listening" | "transcription" | "intent" | "research" | "answer" | "voice";
export type StageStatus = "idle" | "active" | "done" | "skipped";
export type Lang = "off" | "es" | "hi";

export const STAGES: { id: StageId; label: string; tech: string }[] = [
  { id: "listening", label: "Listening", tech: "Silero VAD" },
  { id: "transcription", label: "Transcription", tech: "faster-whisper" },
  { id: "intent", label: "Intent", tech: "Router" },
  { id: "research", label: "Research", tech: "SearXNG" },
  { id: "answer", label: "Answer", tech: "Qwen3 via Ollama" },
  { id: "voice", label: "Voice", tech: "Piper" },
];

export interface Speaker {
  name: string;
  initials: string;
  /** a hue used for the avatar tint */
  hue: number;
  ai?: boolean;
}

export const SPEAKERS: Record<string, Speaker> = {
  Priya: { name: "Priya", initials: "PR", hue: 265 },
  Sam: { name: "Sam", initials: "SA", hue: 215 },
  Lena: { name: "Lena", initials: "LE", hue: 160 },
  Nova: { name: "Nova", initials: "N", hue: 255, ai: true },
};

export interface Segment {
  id: string;
  speaker: keyof typeof SPEAKERS;
  /** seconds since the meeting started, shown as mm:ss */
  offset: number;
  text: string;
  translations: Record<Exclude<Lang, "off">, string>;
  /** true for the line that addressed the assistant */
  addressed?: boolean;
}

export interface Source {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  score: number;
}

export interface SearchResult {
  title: string;
  domain: string;
  score: number;
  /** pages that were opened and read (the top few) */
  read: boolean;
}

export interface Summary {
  overview: string;
  decisions: string[];
  actionItems: { owner: string; task: string; due: string }[];
  openQuestions: string[];
}

export type DemoEvent =
  | { at: number; type: "segment"; segment: Segment }
  | { at: number; type: "stage"; stage: StageId; status: StageStatus; detail?: string }
  | { at: number; type: "query"; query: string }
  | { at: number; type: "results"; results: SearchResult[] }
  | { at: number; type: "answer"; text: string; sources: Source[]; durationMs: number }
  | { at: number; type: "posted" }
  | { at: number; type: "summary"; summary: Summary }
  | { at: number; type: "end" };

export interface Preset {
  id: string;
  label: string;
  question: string;
}

export interface DemoScript {
  preset: Preset;
  events: DemoEvent[];
  duration: number;
}

export interface DemoState {
  segments: Segment[];
  stages: Record<StageId, { status: StageStatus; detail: string }>;
  query: string | null;
  results: SearchResult[];
  answer: { text: string; sources: Source[]; startedAt: number; durationMs: number } | null;
  posted: boolean;
  summary: Summary | null;
  finished: boolean;
  /** which tab the demo suggests showing at this moment */
  focus: "research" | "answer" | "summary";
}

/* ------------------------------------------------------------------------------------------------ */
/* Script content                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

const intro: Segment[] = [
  {
    id: "s1",
    speaker: "Priya",
    offset: 2,
    text: "Okay, let's start. The onboarding redesign is ready behind a feature flag.",
    translations: {
      es: "Bien, empecemos. El rediseño del onboarding está listo detrás de un feature flag.",
      hi: "ठीक है, शुरू करते हैं। ऑनबोर्डिंग का नया डिज़ाइन फ़ीचर फ़्लैग के पीछे तैयार है।",
    },
  },
  {
    id: "s2",
    speaker: "Sam",
    offset: 8,
    text: "I can have the migration script done by Thursday.",
    translations: {
      es: "Puedo tener listo el script de migración para el jueves.",
      hi: "माइग्रेशन स्क्रिप्ट गुरुवार तक तैयार हो जाएगी।",
    },
  },
  {
    id: "s3",
    speaker: "Lena",
    offset: 14,
    text: "Before we lock the base image for the new service, let's check one thing.",
    translations: {
      es: "Antes de fijar la imagen base del nuevo servicio, comprobemos una cosa.",
      hi: "नई सर्विस की बेस इमेज तय करने से पहले, एक बात जाँच लेते हैं।",
    },
  },
];

interface PresetContent {
  preset: Preset;
  asker: keyof typeof SPEAKERS;
  questionTranslations: Segment["translations"];
  intent: string;
  search: null | { query: string; results: SearchResult[] };
  answer: string;
  sources: Source[];
  spoken: string;
  spokenTranslations: Segment["translations"];
  closer: { speaker: keyof typeof SPEAKERS; text: string; translations: Segment["translations"] };
  summary: Summary;
}

const baseDecisions = ["Ship the onboarding redesign behind a feature flag."];
const baseActions = [{ owner: "Sam", task: "Finish the migration script", due: "Thursday" }];

export const PRESETS: PresetContent[] = [
  {
    preset: { id: "python", label: "Latest Python", question: "Hey Nova, what's the latest stable version of Python?" },
    asker: "Lena",
    questionTranslations: {
      es: "Hey Nova, ¿cuál es la última versión estable de Python?",
      hi: "हे नोवा, Python का नवीनतम स्थिर संस्करण कौन-सा है?",
    },
    intent: "web search",
    search: {
      query: "latest stable Python release",
      results: [
        { title: "Download Python", domain: "python.org", score: 0.94, read: true },
        { title: "Status of Python versions", domain: "devguide.python.org", score: 0.89, read: true },
        { title: "PEP 790: Python 3.15 Release Schedule", domain: "peps.python.org", score: 0.83, read: true },
        { title: "History of Python", domain: "wikipedia.org", score: 0.61, read: false },
        { title: "Python release notes, community digest", domain: "reddit.com", score: 0.42, read: false },
      ],
    },
    answer:
      "Python 3.15 is the latest stable release; 3.15.0 shipped in October 2026 [1][3]. " +
      "Python 3.14 still receives bugfix releases, and 3.15 is supported with security fixes until 2031 [2]. " +
      "My take: target 3.15 for the new service if your main dependencies already publish wheels for it.",
    sources: [
      {
        index: 1,
        title: "Download Python",
        url: "https://www.python.org/downloads/",
        domain: "python.org",
        snippet: "Looking for a specific release? Python releases by version number, with release dates and notes.",
        score: 0.94,
      },
      {
        index: 2,
        title: "Status of Python versions",
        url: "https://devguide.python.org/versions/",
        domain: "devguide.python.org",
        snippet: "Supported versions, their status (feature, prerelease, bugfix, security) and end-of-life dates.",
        score: 0.89,
      },
      {
        index: 3,
        title: "PEP 790: Python 3.15 Release Schedule",
        url: "https://peps.python.org/pep-0790/",
        domain: "peps.python.org",
        snippet: "The release schedule for Python 3.15, with the planned dates of each beta, candidate and final.",
        score: 0.83,
      },
    ],
    spoken: "Python 3.15 is the latest stable release. It shipped in October 2026. I posted the sources in the chat.",
    spokenTranslations: {
      es: "Python 3.15 es la última versión estable. Se publicó en octubre de 2026. Dejé las fuentes en el chat.",
      hi: "Python 3.15 नवीनतम स्थिर संस्करण है। यह अक्टूबर 2026 में जारी हुआ। मैंने स्रोत चैट में भेज दिए हैं।",
    },
    closer: {
      speaker: "Sam",
      text: "Great, then 3.15 it is. I'll update the Dockerfile.",
      translations: {
        es: "Perfecto, entonces 3.15. Actualizaré el Dockerfile.",
        hi: "बढ़िया, तो 3.15 ही सही। Dockerfile आज अपडेट हो जाएगा।",
      },
    },
    summary: {
      overview: "Weekly product sync. The onboarding redesign is ready and the team chose the Python runtime for the new service.",
      decisions: [...baseDecisions, "Target Python 3.15 for the new service."],
      actionItems: [...baseActions, { owner: "Sam", task: "Update the Dockerfile to Python 3.15", due: "Friday" }],
      openQuestions: ["Do all key dependencies publish Python 3.15 wheels?"],
    },
  },
  {
    preset: { id: "pgvector", label: "pgvector indexes", question: "Hey Nova, which index types does pgvector support?" },
    asker: "Lena",
    questionTranslations: {
      es: "Hey Nova, ¿qué tipos de índice admite pgvector?",
      hi: "हे नोवा, pgvector कौन-कौन से इंडेक्स टाइप सपोर्ट करता है?",
    },
    intent: "web search",
    search: {
      query: "pgvector index types hnsw ivfflat",
      results: [
        { title: "pgvector: open-source vector similarity search for Postgres", domain: "github.com", score: 0.95, read: true },
        { title: "PostgreSQL documentation: Indexes", domain: "postgresql.org", score: 0.78, read: true },
        { title: "Choosing between HNSW and IVFFlat", domain: "dev.to", score: 0.66, read: true },
        { title: "Vector databases compared", domain: "medium.com", score: 0.48, read: false },
      ],
    },
    answer:
      "pgvector supports two approximate nearest-neighbour indexes: HNSW and IVFFlat [1]. " +
      "HNSW has a better speed and recall trade-off, but builds more slowly and uses more memory; IVFFlat builds faster and needs data in the table before you create it [1]. " +
      "Both are created with a regular CREATE INDEX statement [2]. My take: start with HNSW unless index build time is a problem.",
    sources: [
      {
        index: 1,
        title: "pgvector: open-source vector similarity search for Postgres",
        url: "https://github.com/pgvector/pgvector",
        domain: "github.com",
        snippet: "Supports exact and approximate nearest neighbor search: HNSW and IVFFlat indexes, with L2, inner product and cosine distance.",
        score: 0.95,
      },
      {
        index: 2,
        title: "PostgreSQL documentation: Indexes",
        url: "https://www.postgresql.org/docs/current/indexes.html",
        domain: "postgresql.org",
        snippet: "Indexes are a common way to enhance database performance, created with CREATE INDEX.",
        score: 0.78,
      },
    ],
    spoken: "pgvector supports HNSW and IVFFlat. HNSW is usually the better default. Sources are in the chat.",
    spokenTranslations: {
      es: "pgvector admite HNSW e IVFFlat. HNSW suele ser la mejor opción por defecto. Las fuentes están en el chat.",
      hi: "pgvector HNSW और IVFFlat सपोर्ट करता है। आमतौर पर HNSW बेहतर डिफ़ॉल्ट है। स्रोत चैट में हैं।",
    },
    closer: {
      speaker: "Priya",
      text: "Let's go with HNSW and measure the build time on staging.",
      translations: {
        es: "Vamos con HNSW y midamos el tiempo de construcción en staging.",
        hi: "HNSW ही लेते हैं और स्टेजिंग पर बिल्ड टाइम माप लेते हैं।",
      },
    },
    summary: {
      overview: "Weekly product sync. The onboarding redesign is ready and the team picked a vector index for search.",
      decisions: [...baseDecisions, "Use an HNSW index for embeddings."],
      actionItems: [...baseActions, { owner: "Priya", task: "Measure HNSW index build time on staging", due: "Next sync" }],
      openQuestions: ["How large will the embeddings table be in six months?"],
    },
  },
  {
    preset: { id: "recap", label: "Recap so far", question: "Nova, can you summarize what we've decided so far?" },
    asker: "Priya",
    questionTranslations: {
      es: "Nova, ¿puedes resumir lo que hemos decidido hasta ahora?",
      hi: "नोवा, अब तक के फ़ैसलों का सारांश बताइए।",
    },
    intent: "meeting recap",
    search: null,
    answer:
      "So far: the onboarding redesign ships behind a feature flag, and Sam owns the migration script, due Thursday. " +
      "Lena wants to confirm the base image before the new service is locked. No web search was needed; this comes from the meeting notes.",
    sources: [],
    spoken: "So far, the redesign ships behind a flag, and Sam has the migration script for Thursday.",
    spokenTranslations: {
      es: "Hasta ahora, el rediseño sale detrás de un flag y Sam se encarga del script de migración para el jueves.",
      hi: "अब तक: नया डिज़ाइन फ़्लैग के पीछे जाएगा, और माइग्रेशन स्क्रिप्ट गुरुवार तक सैम के ज़िम्मे है।",
    },
    closer: {
      speaker: "Lena",
      text: "Perfect. I'll pick the base image after lunch.",
      translations: {
        es: "Perfecto. Elegiré la imagen base después de comer.",
        hi: "बढ़िया। बेस इमेज लंच के बाद तय हो जाएगी।",
      },
    },
    summary: {
      overview: "Weekly product sync. The onboarding redesign is ready; owners were confirmed for the next steps.",
      decisions: baseDecisions,
      actionItems: [...baseActions, { owner: "Lena", task: "Choose the base image for the new service", due: "Today" }],
      openQuestions: [],
    },
  },
  {
    preset: { id: "translate", label: "Translate", question: "Nova, translate Sam's last point into Spanish." },
    asker: "Priya",
    questionTranslations: {
      es: "Nova, traduce al español lo último que dijo Sam.",
      hi: "नोवा, सैम की आख़िरी बात का स्पेनिश में अनुवाद करो।",
    },
    intent: "translation",
    search: null,
    answer: "In Spanish: \u201cPuedo tener listo el script de migración para el jueves.\u201d",
    sources: [],
    spoken: "Puedo tener listo el script de migración para el jueves.",
    spokenTranslations: {
      es: "Puedo tener listo el script de migración para el jueves.",
      hi: "माइग्रेशन स्क्रिप्ट गुरुवार तक तैयार हो जाएगी।",
    },
    closer: {
      speaker: "Sam",
      text: "Thanks. I'll paste that into the thread for the Madrid team.",
      translations: {
        es: "Gracias. Lo pego en el hilo para el equipo de Madrid.",
        hi: "धन्यवाद। इसे मैड्रिड टीम के थ्रेड में भेज देते हैं।",
      },
    },
    summary: {
      overview: "Weekly product sync. The onboarding redesign is ready; an update was translated for the Madrid team.",
      decisions: baseDecisions,
      actionItems: [...baseActions, { owner: "Sam", task: "Share the Spanish update with the Madrid team", due: "Today" }],
      openQuestions: [],
    },
  },
];

export const PRESET_LIST: Preset[] = PRESETS.map((p) => p.preset);

/* ------------------------------------------------------------------------------------------------ */
/* Script builder                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

/** Characters per second for the streamed answer. */
const STREAM_CPS = 70;

export function buildScript(presetId: string): DemoScript {
  const content = PRESETS.find((p) => p.preset.id === presetId) ?? PRESETS[0]!;
  const ev: DemoEvent[] = [];
  let t = 0;

  ev.push({ at: 0, type: "stage", stage: "listening", status: "active", detail: "speech detected" });
  ev.push({ at: 300, type: "stage", stage: "transcription", status: "active", detail: "whisper small, int8" });
  intro.forEach((segment, i) => ev.push({ at: 700 + i * 1700, type: "segment", segment }));
  t = 700 + intro.length * 1700;

  // The addressed question.
  ev.push({
    at: t,
    type: "segment",
    segment: {
      id: "q",
      speaker: content.asker,
      offset: 21,
      text: content.preset.question,
      translations: content.questionTranslations,
      addressed: true,
    },
  });
  ev.push({ at: t + 150, type: "stage", stage: "intent", status: "active", detail: "wake word detected" });
  t += 1000;
  ev.push({ at: t, type: "stage", stage: "intent", status: "done", detail: content.intent });

  if (content.search) {
    ev.push({ at: t + 100, type: "stage", stage: "research", status: "active", detail: "querying SearXNG" });
    ev.push({ at: t + 300, type: "query", query: content.search.query });
    ev.push({ at: t + 1100, type: "results", results: content.search.results });
    const read = content.search.results.filter((r) => r.read).length;
    ev.push({
      at: t + 2300,
      type: "stage",
      stage: "research",
      status: "done",
      detail: `${content.search.results.length} results, read ${read}`,
    });
    t += 2400;
  } else {
    ev.push({ at: t + 100, type: "stage", stage: "research", status: "skipped", detail: "not needed" });
    t += 400;
  }

  const durationMs = Math.round((content.answer.length / STREAM_CPS) * 1000);
  ev.push({ at: t, type: "stage", stage: "answer", status: "active", detail: "qwen3:4b, streaming" });
  ev.push({ at: t + 200, type: "answer", text: content.answer, sources: content.sources, durationMs });
  t += 200 + durationMs;
  const cited = content.sources.length;
  ev.push({
    at: t,
    type: "stage",
    stage: "answer",
    status: "done",
    detail: cited ? `${cited} sources cited` : "from meeting memory",
  });

  ev.push({ at: t + 100, type: "stage", stage: "voice", status: "active", detail: "speaking" });
  ev.push({
    at: t + 300,
    type: "segment",
    segment: { id: "a", speaker: "Nova", offset: 27, text: content.spoken, translations: content.spokenTranslations },
  });
  ev.push({ at: t + 600, type: "posted" });
  t += 2600;
  ev.push({ at: t, type: "stage", stage: "voice", status: "done", detail: "spoken, in chat" });

  ev.push({
    at: t + 900,
    type: "segment",
    segment: { id: "c", speaker: content.closer.speaker, offset: 34, text: content.closer.text, translations: content.closer.translations },
  });
  t += 2600;
  ev.push({ at: t, type: "stage", stage: "listening", status: "done", detail: "meeting ended" });
  ev.push({ at: t, type: "stage", stage: "transcription", status: "done", detail: "6 lines" });
  ev.push({ at: t + 200, type: "summary", summary: content.summary });
  ev.push({ at: t + 400, type: "end" });

  ev.sort((a, b) => a.at - b.at);
  return { preset: content.preset, events: ev, duration: t + 400 };
}

/* ------------------------------------------------------------------------------------------------ */
/* State                                                                                             */
/* ------------------------------------------------------------------------------------------------ */

export function initialState(): DemoState {
  const stages = Object.fromEntries(STAGES.map((s) => [s.id, { status: "idle" as StageStatus, detail: "" }])) as DemoState["stages"];
  return { segments: [], stages, query: null, results: [], answer: null, posted: false, summary: null, finished: false, focus: "research" };
}

export function reduce(state: DemoState, event: DemoEvent): DemoState {
  switch (event.type) {
    case "segment":
      return { ...state, segments: [...state.segments, event.segment] };
    case "stage":
      return {
        ...state,
        stages: { ...state.stages, [event.stage]: { status: event.status, detail: event.detail ?? "" } },
      };
    case "query":
      return { ...state, query: event.query, focus: "research" };
    case "results":
      return { ...state, results: event.results };
    case "answer":
      return {
        ...state,
        answer: { text: event.text, sources: event.sources, startedAt: event.at, durationMs: event.durationMs },
        focus: "answer",
      };
    case "posted":
      return { ...state, posted: true };
    case "summary":
      return { ...state, summary: event.summary, focus: "summary" };
    case "end":
      return { ...state, finished: true };
  }
}

/** The visible state at time t (ms since play started). */
export function stateAt(script: DemoScript, t: number): DemoState {
  let s = initialState();
  for (const e of script.events) {
    if (e.at > t) break;
    s = reduce(s, e);
  }
  return s;
}

/** How much of the streamed answer is visible at time t. Never cuts a citation marker in half. */
export function visibleAnswer(state: DemoState, t: number): { text: string; done: boolean } {
  const a = state.answer;
  if (!a) return { text: "", done: false };
  const p = a.durationMs <= 0 ? 1 : Math.min(1, Math.max(0, (t - a.startedAt) / a.durationMs));
  if (p >= 1) return { text: a.text, done: true };
  let n = Math.floor(a.text.length * p);
  const open = a.text.lastIndexOf("[", n);
  const close = a.text.lastIndexOf("]", n - 1);
  if (open > close && open < n) n = open; // inside "[12": hold until the marker is complete
  return { text: a.text.slice(0, n), done: false };
}

/* ------------------------------------------------------------------------------------------------ */
/* Citations                                                                                         */
/* ------------------------------------------------------------------------------------------------ */

export type AnswerPart = { kind: "text"; text: string } | { kind: "cite"; n: number };

/** Split an answer into text and [n] citation markers, as the backend formats them. */
export function parseCitations(text: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  const re = /\[(\d{1,2})\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push({ kind: "text", text: text.slice(last, m.index) });
    parts.push({ kind: "cite", n: Number(m[1]) });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

export function formatOffset(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Who is speaking at time t: the author of a line for 1.6 s after it appears, or Nova while the voice stage runs. */
export function currentSpeaker(script: DemoScript, t: number): string | null {
  let who: string | null = null;
  for (const e of script.events) {
    if (e.at > t) break;
    if (e.type === "segment" && t - e.at < 1600) who = e.segment.speaker;
  }
  const st = stateAt(script, t);
  if (st.stages.voice.status === "active") return "Nova";
  return who;
}

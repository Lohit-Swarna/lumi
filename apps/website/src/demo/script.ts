/**
 * Scripted, deterministic demo of one meeting with Lumi. Nothing here touches the microphone or the
 * network: a script is a list of timed events, and the visible state at time t is a pure fold of every
 * event at or before t (see `stateAt`). That keeps play, pause, seek and restart trivial and testable.
 *
 * The call: Lumi notices the meeting and asks to join, joins after a yes, says hello in the chat as an AI,
 * listens, drafts a doc that someone asks for while people talk, answers a "Hey Lumi" question in the chat
 * (asking before it searches the web), shares a recap before the call ends and writes the notes.
 */

export type StageId = "ask" | "listen" | "doc" | "wake" | "research" | "answer" | "notes";
export type StageStatus = "idle" | "active" | "done" | "skipped";
export type Lang = "off" | "es" | "hi";

export const STAGES: { id: StageId; label: string; hint: string }[] = [
  { id: "ask", label: "Asks to join", hint: "waits for your yes" },
  { id: "listen", label: "Listens", hint: "live transcript" },
  { id: "doc", label: "Drafts a doc", hint: "live, as you talk" },
  { id: "wake", label: "Hears its name", hint: "\u201cHey Lumi\u201d" },
  { id: "research", label: "Looks it up", hint: "only when needed" },
  { id: "answer", label: "Answers", hint: "with sources" },
  { id: "notes", label: "Recap and notes", hint: "before the call ends" },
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
  Lumi: { name: "Lumi", initials: "L", hue: 255, ai: true },
};

export const MEETING = { title: "Weekly launch sync", app: "Google Meet" };

export interface Segment {
  id: string;
  speaker: keyof typeof SPEAKERS;
  /** seconds since the meeting started, shown as mm:ss */
  offset: number;
  text: string;
  translations: Record<Exclude<Lang, "off">, string>;
  /** true for the line that addressed Lumi */
  addressed?: boolean;
  /** true for Lumi's own introduction */
  intro?: boolean;
  /** true for the line that asked Lumi for a doc */
  asksForDoc?: boolean;
}

/** The answers Lumi offers before it searches the web (contract: once | meeting | always | deny). */
export const APPROVAL_CHOICES = [
  { decision: "once", label: "Allow once" },
  { decision: "meeting", label: "This meeting" },
  { decision: "always", label: "Always" },
  { decision: "deny", label: "Don't" },
] as const;
export type ApprovalDecision = (typeof APPROVAL_CHOICES)[number]["decision"];

export interface Approval {
  asker: string;
  question: string;
  query: string;
  decision: ApprovalDecision | null;
}

export interface Doc {
  title: string;
  lines: string[];
  status: "drafting" | "ready";
}

export interface Source {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

export interface SearchResult {
  title: string;
  domain: string;
  /** relevance, 0..1, shown as a bar */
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
  | { at: number; type: "prompt" }
  | { at: number; type: "joined" }
  | { at: number; type: "segment"; segment: Segment }
  | { at: number; type: "stage"; stage: StageId; status: StageStatus; detail?: string }
  | { at: number; type: "query"; query: string }
  | { at: number; type: "results"; results: SearchResult[] }
  | { at: number; type: "answer"; text: string; sources: Source[]; durationMs: number }
  | { at: number; type: "posted" }
  | { at: number; type: "summary"; summary: Summary }
  | { at: number; type: "approval"; asker: string; question: string; query: string }
  | { at: number; type: "approval_answer"; decision: ApprovalDecision }
  | { at: number; type: "doc_start"; title: string }
  | { at: number; type: "doc_line"; line: string }
  | { at: number; type: "doc_ready" }
  | { at: number; type: "recap" }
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
  /** when the simulated "Join" press happens; pressing Join earlier seeks here */
  joinAt: number;
}

/** Where Lumi is in the meeting. */
export type Presence = "away" | "asking" | "joined";

export interface DemoState {
  presence: Presence;
  segments: Segment[];
  stages: Record<StageId, { status: StageStatus; detail: string }>;
  query: string | null;
  results: SearchResult[];
  answer: { text: string; sources: Source[]; startedAt: number; durationMs: number } | null;
  posted: boolean;
  summary: Summary | null;
  finished: boolean;
  /** the web search Lumi asked about, and the answer it got */
  approval: Approval | null;
  /** the doc Lumi drafts while people talk */
  doc: Doc | null;
  /** a recap was posted in the chat before the call ended */
  recapShared: boolean;
  /** which tab the demo suggests showing at this moment */
  focus: "research" | "answer" | "doc" | "summary";
}

/* ------------------------------------------------------------------------------------------------ */
/* Script content                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

const lumiIntro: Segment = {
  id: "hello",
  speaker: "Lumi",
  offset: 1,
  intro: true,
  text: "Hi everyone, I'm Lumi, an AI assistant. I'll take notes for Priya today and keep the transcript, never the audio.",
  translations: {
    es: "Hola a todos, soy Lumi, un asistente de IA. Hoy tomaré notas para Priya y guardaré la transcripción, nunca el audio.",
    hi: "सभी को नमस्ते, मैं Lumi हूँ, एक AI असिस्टेंट। आज Priya के लिए नोट्स मेरे ज़िम्मे हैं। ट्रांसक्रिप्ट रखा जाएगा, ऑडियो कभी नहीं।",
  },
};

export const DOC_TITLE = "Launch plan";

const docRequest: Segment = {
  id: "d",
  speaker: "Priya",
  offset: 13,
  text: "Lumi, start a launch plan doc while we talk.",
  asksForDoc: true,
  translations: {
    es: "Lumi, empieza un documento con el plan de lanzamiento mientras hablamos.",
    hi: "Lumi, हम बात करते हुए लॉन्च प्लान का एक डॉक शुरू कर दो।",
  },
};

const docStarted: Segment = {
  id: "ds",
  speaker: "Lumi",
  offset: 14,
  text: `I started "${DOC_TITLE}". It's on this meeting's page in Lumi.`,
  translations: {
    es: `Empecé "${DOC_TITLE}". Está en la página de esta reunión en Lumi.`,
    hi: `मैंने "${DOC_TITLE}" शुरू कर दिया है। यह Lumi में इस मीटिंग के पेज पर है।`,
  },
};

const recapSegment: Segment = {
  id: "r",
  speaker: "Lumi",
  offset: 40,
  text: "Before we wrap up, here's a recap: the decisions and action items are in the chat and on this meeting's page.",
  translations: {
    es: "Antes de terminar, aquí va un resumen: las decisiones y las tareas están en el chat y en la página de esta reunión.",
    hi: "ख़त्म करने से पहले एक सार: फ़ैसले और काम चैट में और इस मीटिंग के पेज पर हैं।",
  },
};

/** What the doc says as the call goes on (the last line depends on the question asked). */
export const DOC_LINES = [
  "Pricing page goes live next Tuesday.",
  "Sam drafts the customer email by Thursday.",
  "Open: a time for the Tokyo kickoff.",
  "Open: getting everyone to the Paris workshop.",
];

const intro: Segment[] = [
  {
    id: "s1",
    speaker: "Priya",
    offset: 5,
    text: "Thanks, Lumi. So, the new pricing page is ready to go live next Tuesday.",
    translations: {
      es: "Gracias, Lumi. Bueno, la nueva página de precios está lista para publicarse el próximo martes.",
      hi: "धन्यवाद, Lumi. तो, नया प्राइसिंग पेज अगले मंगलवार को लाइव होने के लिए तैयार है।",
    },
  },
  {
    id: "s2",
    speaker: "Sam",
    offset: 11,
    text: "I'll have the customer email drafted by Thursday.",
    translations: {
      es: "Tendré listo el borrador del correo para los clientes el jueves.",
      hi: "ग्राहकों वाला ईमेल गुरुवार तक ड्राफ़्ट हो जाएगा।",
    },
  },
  {
    id: "s3",
    speaker: "Lena",
    offset: 17,
    text: "Two things left: a time for the Tokyo kickoff, and getting everyone to the Paris workshop.",
    translations: {
      es: "Quedan dos cosas: una hora para el arranque con Tokio y cómo llevar a todos al taller de París.",
      hi: "दो बातें बाकी हैं: टोक्यो किकऑफ़ का समय, और सबको पेरिस वर्कशॉप तक पहुँचाना।",
    },
  },
];

interface PresetContent {
  preset: Preset;
  asker: keyof typeof SPEAKERS;
  questionTranslations: Segment["translations"];
  /** what Lumi understood, in plain words */
  intent: string;
  search: null | { query: string; results: SearchResult[] };
  answer: string;
  sources: Source[];
  spoken: string;
  spokenTranslations: Segment["translations"];
  closer: { speaker: keyof typeof SPEAKERS; text: string; translations: Segment["translations"] };
  summary: Summary;
  /** what the doc gains from the answer, if anything */
  docLine?: string;
}

const baseDecisions = ["Launch the new pricing page next Tuesday."];
const baseActions = [{ owner: "Sam", task: "Draft the customer email", due: "Thursday" }];

export const PRESETS: PresetContent[] = [
  {
    preset: {
      id: "timezone",
      label: "Time zones",
      question: "Hey Lumi, if we meet at 9 am in Berlin, what time is that in Tokyo?",
    },
    asker: "Lena",
    questionTranslations: {
      es: "Hey Lumi, si nos reunimos a las 9 de la mañana en Berlín, ¿qué hora es en Tokio?",
      hi: "हे Lumi, अगर हम बर्लिन में सुबह 9 बजे मिलें, तो टोक्यो में कितने बजे होंगे?",
    },
    intent: "a question for the web",
    search: {
      query: "time difference Berlin Tokyo",
      results: [
        { title: "Time zone in Tokyo, Japan", domain: "timeanddate.com", score: 0.93, read: true },
        { title: "Daylight saving time in Berlin, Germany", domain: "timeanddate.com", score: 0.88, read: true },
        { title: "Berlin to Tokyo time converter", domain: "worldtimebuddy.com", score: 0.76, read: true },
        { title: "Japan Standard Time", domain: "wikipedia.org", score: 0.58, read: false },
      ],
    },
    answer:
      "9 am in Berlin is 5 pm in Tokyo. Japan is eight hours ahead of Berlin in winter and doesn't change its clocks [1]. " +
      "From the last Sunday in March, when Berlin moves to summer time, the gap is seven hours, so 9 am becomes 4 pm [2]. " +
      "If the kickoff is in April, tell the Tokyo team 4 pm.",
    sources: [
      {
        index: 1,
        title: "Time zone in Tokyo, Japan",
        url: "https://www.timeanddate.com/time/zone/japan/tokyo",
        domain: "timeanddate.com",
        snippet: "Japan Standard Time is 9 hours ahead of UTC. Japan does not observe daylight saving time.",
      },
      {
        index: 2,
        title: "Daylight saving time in Berlin, Germany",
        url: "https://www.timeanddate.com/time/change/germany/berlin",
        domain: "timeanddate.com",
        snippet: "Clocks go forward one hour on the last Sunday of March and back on the last Sunday of October.",
      },
    ],
    spoken: "9 am in Berlin is 5 pm in Tokyo, or 4 pm once Berlin moves to summer time. The sources are in the chat.",
    spokenTranslations: {
      es: "Las 9 de la mañana en Berlín son las 5 de la tarde en Tokio, o las 4 cuando Berlín pase al horario de verano. Las fuentes están en el chat.",
      hi: "बर्लिन में सुबह 9 बजे टोक्यो में शाम 5 बजे होते हैं, और बर्लिन में समर टाइम शुरू होने पर शाम 4 बजे। स्रोत चैट में हैं।",
    },
    closer: {
      speaker: "Sam",
      text: "Then 9 am Berlin it is. I'll send the invite.",
      translations: {
        es: "Entonces, a las 9 de Berlín. Enviaré la invitación.",
        hi: "तो बर्लिन के सुबह 9 बजे तय। इनवाइट मेरी तरफ़ से जाएगा।",
      },
    },
    summary: {
      overview: "Weekly launch sync. The new pricing page is ready, and the team set a time for the kickoff with the Tokyo team.",
      decisions: [...baseDecisions, "Hold the Tokyo kickoff at 9 am Berlin time (5 pm in Tokyo)."],
      actionItems: [...baseActions, { owner: "Sam", task: "Send the kickoff invite", due: "Today" }],
      openQuestions: ["Will the kickoff fall after the clocks change at the end of March?"],
    },
    docLine: "Tokyo kickoff: 9 am Berlin, 5 pm Tokyo.",
  },
  {
    preset: { id: "train", label: "Travel time", question: "Hey Lumi, how long is the train from London to Paris?" },
    asker: "Lena",
    questionTranslations: {
      es: "Hey Lumi, ¿cuánto tarda el tren de Londres a París?",
      hi: "हे Lumi, लंदन से पेरिस ट्रेन से कितना समय लगता है?",
    },
    intent: "a question for the web",
    search: {
      query: "London to Paris train journey time",
      results: [
        { title: "The man in seat 61: London to Paris by train", domain: "seat61.com", score: 0.92, read: true },
        { title: "Eurostar", domain: "wikipedia.org", score: 0.84, read: true },
        { title: "Eurostar: trains to Paris", domain: "eurostar.com", score: 0.8, read: true },
        { title: "Train or plane to Paris? A traveller's forum", domain: "tripadvisor.com", score: 0.44, read: false },
      ],
    },
    answer:
      "The direct train from London St Pancras to Paris Gare du Nord takes about 2 hours 20 minutes [1][2]. " +
      "Leave extra time before departure for security and passport checks at the station [1][3]. " +
      "From city centre to city centre, that is usually quicker than flying.",
    sources: [
      {
        index: 1,
        title: "The man in seat 61: London to Paris by train",
        url: "https://www.seat61.com/London-to-Paris-train.htm",
        domain: "seat61.com",
        snippet: "Eurostar trains link London St Pancras with Paris Gare du Nord, city centre to city centre.",
      },
      {
        index: 2,
        title: "Eurostar",
        url: "https://en.wikipedia.org/wiki/Eurostar",
        domain: "wikipedia.org",
        snippet: "High-speed trains through the Channel Tunnel connect London with Paris in a little over two hours.",
      },
      {
        index: 3,
        title: "Eurostar: trains to Paris",
        url: "https://www.eurostar.com/",
        domain: "eurostar.com",
        snippet: "Plan your journey, check in before departure and travel between London and Paris.",
      },
    ],
    spoken: "About two hours and twenty minutes, London St Pancras to Paris Gare du Nord. The sources are in the chat.",
    spokenTranslations: {
      es: "Unas dos horas y veinte minutos, de London St Pancras a París Gare du Nord. Las fuentes están en el chat.",
      hi: "लंदन सेंट पैनक्रास से पेरिस गार दु नॉर तक लगभग दो घंटे बीस मिनट। स्रोत चैट में हैं।",
    },
    closer: {
      speaker: "Priya",
      text: "Great, the train it is. I'll book seats for everyone.",
      translations: {
        es: "Perfecto, vamos en tren. Reservaré asientos para todos.",
        hi: "बढ़िया, ट्रेन ही ठीक है। सबकी सीटें बुक करना मेरे ज़िम्मे।",
      },
    },
    summary: {
      overview: "Weekly launch sync. The new pricing page is ready, and the team chose how to travel to the Paris workshop.",
      decisions: [...baseDecisions, "Take the train to the Paris workshop."],
      actionItems: [...baseActions, { owner: "Priya", task: "Book train seats for the workshop", due: "Friday" }],
      openQuestions: ["What time should the Tokyo kickoff be?"],
    },
    docLine: "Paris workshop: everyone takes the train; Priya books the seats.",
  },
  {
    preset: { id: "recap", label: "Recap so far", question: "Hey Lumi, can you sum up what we've decided so far?" },
    asker: "Priya",
    questionTranslations: {
      es: "Hey Lumi, ¿puedes resumir lo que hemos decidido hasta ahora?",
      hi: "हे Lumi, अब तक के फ़ैसलों का सारांश बताइए।",
    },
    intent: "a recap of this meeting",
    search: null,
    answer:
      "So far: the new pricing page goes live next Tuesday, and Sam is drafting the customer email for Thursday. " +
      "Still open: a time for the Tokyo kickoff and travel to the Paris workshop. This comes from the meeting itself, so no web search was needed.",
    sources: [],
    spoken: "So far: the pricing page goes live next Tuesday, and Sam drafts the customer email by Thursday.",
    spokenTranslations: {
      es: "Hasta ahora: la página de precios se publica el próximo martes y Sam redacta el correo para los clientes antes del jueves.",
      hi: "अब तक: प्राइसिंग पेज अगले मंगलवार को लाइव होगा, और ग्राहकों वाला ईमेल गुरुवार तक Sam ड्राफ़्ट करेंगे।",
    },
    closer: {
      speaker: "Lena",
      text: "Perfect. Then let's sort out Tokyo and Paris next week.",
      translations: {
        es: "Perfecto. Entonces resolvemos lo de Tokio y París la próxima semana.",
        hi: "बढ़िया। तो टोक्यो और पेरिस अगले हफ़्ते तय करते हैं।",
      },
    },
    summary: {
      overview: "Weekly launch sync. The new pricing page is ready; the Tokyo kickoff and the Paris trip move to next week.",
      decisions: baseDecisions,
      actionItems: [...baseActions, { owner: "Lena", task: "Put Tokyo and Paris on next week's agenda", due: "Monday" }],
      openQuestions: ["What time should the Tokyo kickoff be?", "How does everyone get to Paris?"],
    },
  },
  {
    preset: { id: "translate", label: "Translate", question: "Hey Lumi, translate Sam's last point into Spanish." },
    asker: "Priya",
    questionTranslations: {
      es: "Hey Lumi, traduce al español lo último que dijo Sam.",
      hi: "हे Lumi, Sam की आख़िरी बात का स्पेनिश में अनुवाद कीजिए।",
    },
    intent: "a translation",
    search: null,
    answer: "In Spanish: \u201cTendré listo el borrador del correo para los clientes el jueves.\u201d",
    sources: [],
    spoken: "Tendré listo el borrador del correo para los clientes el jueves.",
    spokenTranslations: {
      es: "Tendré listo el borrador del correo para los clientes el jueves.",
      hi: "ग्राहकों वाला ईमेल गुरुवार तक ड्राफ़्ट हो जाएगा।",
    },
    closer: {
      speaker: "Sam",
      text: "Thanks. I'll share that with the Madrid team.",
      translations: {
        es: "Gracias. Se lo paso al equipo de Madrid.",
        hi: "धन्यवाद। यह मैड्रिड टीम के साथ शेयर कर देते हैं।",
      },
    },
    summary: {
      overview: "Weekly launch sync. The new pricing page is ready; Sam's update was translated for the Madrid team.",
      decisions: baseDecisions,
      actionItems: [...baseActions, { owner: "Sam", task: "Share the Spanish update with the Madrid team", due: "Today" }],
      openQuestions: [],
    },
    docLine: "Spanish update goes to the Madrid team.",
  },
];

export const PRESET_LIST: Preset[] = PRESETS.map((p) => p.preset);

/* ------------------------------------------------------------------------------------------------ */
/* Script builder                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

/** Characters per second for the streamed answer. */
const STREAM_CPS = 70;
/** When Lumi asks to join, and when the simulated "Join" press happens. */
export const PROMPT_AT = 250;
export const JOIN_AT = 2800;

export function buildScript(presetId: string): DemoScript {
  const content = PRESETS.find((p) => p.preset.id === presetId) ?? PRESETS[0]!;
  const ev: DemoEvent[] = [];

  // Lumi notices the meeting and asks.
  ev.push({ at: PROMPT_AT, type: "prompt" });
  ev.push({ at: PROMPT_AT, type: "stage", stage: "ask", status: "active", detail: "\u201cHey, can I join in?\u201d" });
  ev.push({ at: JOIN_AT, type: "joined" });
  ev.push({ at: JOIN_AT, type: "stage", stage: "ask", status: "done", detail: "you said Join" });
  ev.push({ at: JOIN_AT + 200, type: "stage", stage: "listen", status: "active", detail: "transcribing live" });
  let t = JOIN_AT + 500;

  // It says hello in the chat, then the meeting goes on.
  ev.push({ at: t, type: "segment", segment: lumiIntro });
  t += 1900;
  ev.push({ at: t, type: "segment", segment: intro[0]! });
  t += 1700;
  ev.push({ at: t, type: "segment", segment: intro[1]! });
  t += 1700;
  // Priya asks for a doc; Lumi starts it from what was said and tells the chat where it is.
  ev.push({ at: t, type: "segment", segment: docRequest });
  ev.push({ at: t + 150, type: "stage", stage: "doc", status: "active", detail: "drafting from the call" });
  ev.push({ at: t + 900, type: "segment", segment: docStarted });
  ev.push({ at: t + 900, type: "doc_start", title: DOC_TITLE });
  ev.push({ at: t + 1300, type: "doc_line", line: DOC_LINES[0]! });
  ev.push({ at: t + 1700, type: "doc_line", line: DOC_LINES[1]! });
  t += 2200;
  ev.push({ at: t, type: "segment", segment: intro[2]! });
  ev.push({ at: t + 900, type: "doc_line", line: DOC_LINES[2]! });
  ev.push({ at: t + 1300, type: "doc_line", line: DOC_LINES[3]! });
  t += 1700;

  // The question.
  ev.push({
    at: t,
    type: "segment",
    segment: {
      id: "q",
      speaker: content.asker,
      offset: 23,
      text: content.preset.question,
      translations: content.questionTranslations,
      addressed: true,
    },
  });
  ev.push({ at: t + 150, type: "stage", stage: "wake", status: "active", detail: "heard its name" });
  t += 1000;
  ev.push({ at: t, type: "stage", stage: "wake", status: "done", detail: content.intent });

  if (content.search) {
    // The first web search of a meeting waits for the owner's OK; "This meeting" covers the rest of the call.
    ev.push({ at: t + 100, type: "stage", stage: "research", status: "active", detail: "asking you first" });
    ev.push({
      at: t + 100,
      type: "approval",
      asker: content.asker,
      question: content.preset.question.replace(/^Hey Lumi,\s*(.)/, (_, c: string) => c.toUpperCase()),
      query: content.search.query,
    });
    ev.push({ at: t + 1500, type: "approval_answer", decision: "meeting" });
    ev.push({ at: t + 1500, type: "stage", stage: "research", status: "active", detail: "searching the web" });
    ev.push({ at: t + 1700, type: "query", query: content.search.query });
    ev.push({ at: t + 2500, type: "results", results: content.search.results });
    const read = content.search.results.filter((r) => r.read).length;
    ev.push({ at: t + 3700, type: "stage", stage: "research", status: "done", detail: `read ${read} pages` });
    t += 3800;
  } else {
    ev.push({ at: t + 100, type: "stage", stage: "research", status: "skipped", detail: "not needed" });
    t += 400;
  }

  const durationMs = Math.round((content.answer.length / STREAM_CPS) * 1000);
  ev.push({ at: t, type: "stage", stage: "answer", status: "active", detail: "writing" });
  ev.push({ at: t + 200, type: "answer", text: content.answer, sources: content.sources, durationMs });
  t += 200 + durationMs;
  const cited = content.sources.length;
  ev.push({
    at: t,
    type: "stage",
    stage: "answer",
    status: "done",
    detail: cited ? `${cited} sources` : "from the meeting",
  });

  // Short reply in the chat.
  ev.push({
    at: t + 300,
    type: "segment",
    segment: { id: "a", speaker: "Lumi", offset: 30, text: content.spoken, translations: content.spokenTranslations },
  });
  ev.push({ at: t + 600, type: "posted" });
  t += 2600;

  ev.push({
    at: t + 600,
    type: "segment",
    segment: { id: "c", speaker: content.closer.speaker, offset: 37, text: content.closer.text, translations: content.closer.translations },
  });
  if (content.docLine) ev.push({ at: t + 1500, type: "doc_line", line: content.docLine });
  t += 2400;
  // A recap in the chat while everyone is still there.
  ev.push({ at: t, type: "stage", stage: "notes", status: "active", detail: "sharing a recap" });
  ev.push({ at: t + 300, type: "segment", segment: recapSegment });
  ev.push({ at: t + 300, type: "recap" });
  t += 2200;
  ev.push({ at: t, type: "doc_ready" });
  ev.push({ at: t, type: "stage", stage: "doc", status: "done", detail: `\u201c${DOC_TITLE}\u201d is ready` });
  ev.push({ at: t, type: "stage", stage: "listen", status: "done", detail: "meeting ended" });
  ev.push({ at: t + 100, type: "stage", stage: "notes", status: "active", detail: "summarising" });
  ev.push({ at: t + 900, type: "summary", summary: content.summary });
  ev.push({ at: t + 900, type: "stage", stage: "notes", status: "done", detail: "recap and summary" });
  ev.push({ at: t + 1100, type: "end" });

  ev.sort((a, b) => a.at - b.at);
  return { preset: content.preset, events: ev, duration: t + 1100, joinAt: JOIN_AT };
}

/* ------------------------------------------------------------------------------------------------ */
/* State                                                                                             */
/* ------------------------------------------------------------------------------------------------ */

export function initialState(): DemoState {
  const stages = Object.fromEntries(STAGES.map((s) => [s.id, { status: "idle" as StageStatus, detail: "" }])) as DemoState["stages"];
  return {
    presence: "away",
    segments: [],
    stages,
    query: null,
    results: [],
    answer: null,
    posted: false,
    summary: null,
    finished: false,
    approval: null,
    doc: null,
    recapShared: false,
    focus: "research",
  };
}

export function reduce(state: DemoState, event: DemoEvent): DemoState {
  switch (event.type) {
    case "prompt":
      return { ...state, presence: "asking" };
    case "joined":
      return { ...state, presence: "joined" };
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
    case "approval":
      return { ...state, approval: { asker: event.asker, question: event.question, query: event.query, decision: null }, focus: "research" };
    case "approval_answer":
      return state.approval ? { ...state, approval: { ...state.approval, decision: event.decision } } : state;
    case "doc_start":
      return { ...state, doc: { title: event.title, lines: [], status: "drafting" }, focus: "doc" };
    case "doc_line":
      return state.doc ? { ...state, doc: { ...state.doc, lines: [...state.doc.lines, event.line] } } : state;
    case "doc_ready":
      return state.doc ? { ...state, doc: { ...state.doc, status: "ready" } } : state;
    case "recap":
      return { ...state, recapShared: true };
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

/** Split an answer into text and [n] citation markers. */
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

/** How long a spoken line counts as "being spoken" after it appears. */
const SPEAKING_MS = 1600;
const LUMI_SPEAKING_MS = 2400;

/** Who is speaking at time t: the author of a line for a moment after it appears. */
export function currentSpeaker(script: DemoScript, t: number): string | null {
  let who: string | null = null;
  for (const e of script.events) {
    if (e.at > t) break;
    if (e.type === "segment") {
      const window = e.segment.speaker === "Lumi" ? LUMI_SPEAKING_MS : SPEAKING_MS;
      who = t - e.at < window ? e.segment.speaker : null;
    }
  }
  return who;
}

/** Lumi's mascot state at time t, for the orb in the demo. */
export function lumiMood(script: DemoScript, t: number): "idle" | "asking" | "listening" | "thinking" | "speaking" {
  const st = stateAt(script, t);
  if (st.presence === "away") return "idle";
  if (st.presence === "asking") return "asking";
  if (st.approval && st.approval.decision === null) return "asking";
  if (currentSpeaker(script, t) === "Lumi") return "speaking";
  if (st.stages.wake.status === "active" || st.stages.research.status === "active" || st.stages.answer.status === "active") {
    return "thinking";
  }
  if (st.finished) return "idle";
  return "listening";
}

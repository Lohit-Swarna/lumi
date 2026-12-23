/**
 * Realistic fixture data for demo mode. Dates are generated relative to "now" so the UI always looks current.
 * Every name, company and conversation here is fictional.
 */
import type {
  Activity,
  Detection,
  Health,
  Interaction,
  Meeting,
  MeetingDetail,
  Models,
  SearchRecord,
  Segment,
  SetupStatus,
  Source,
  Summary,
} from "../types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const iso = (t: number) => new Date(t).toISOString();

type Line = [speaker: string, text: string, extra?: { source?: "chat" | "assistant"; language?: string; translation?: string }];

export interface MeetingFixture {
  meeting: Meeting;
  lines: Line[];
  interactions: Omit<Interaction, "id" | "meeting_id" | "created_at">[];
  notes: string;
  /** Seconds between transcript lines. */
  pace: number;
}

// ------------------------------------------------------------------ sources

export const SRC = {
  pgvector: { title: "pgvector: open-source vector similarity search for Postgres", url: "https://github.com/pgvector/pgvector", domain: "github.com", snippet: "Supports exact and approximate nearest neighbor search with HNSW and IVFFlat indexes. HNSW was added in 0.5.0.", engine: "google" },
  pgvectorRelease: { title: "pgvector 0.5.0 released: HNSW indexes", url: "https://www.postgresql.org/about/news/pgvector-050-released-2700/", domain: "postgresql.org", snippet: "HNSW indexes provide better query performance than IVFFlat in terms of speed-recall trade-off, at the cost of slower build times.", engine: "duckduckgo" },
  hnswTuning: { title: "Optimizing vector search with HNSW parameters", url: "https://neon.tech/blog/optimizing-vector-search-performance-with-pgvector", domain: "neon.tech", snippet: "Raising ef_search improves recall at the cost of latency; m=16 and ef_construction=64 are sensible defaults.", engine: "brave" },
  redisStreams: { title: "Redis Streams", url: "https://redis.io/docs/latest/develop/data-types/streams/", domain: "redis.io", snippet: "Unlike Pub/Sub, streams persist messages and support consumer groups, so a consumer that disconnects can resume.", engine: "google" },
  redisPubsub: { title: "Redis Pub/Sub", url: "https://redis.io/docs/latest/develop/interact/pubsub/", domain: "redis.io", snippet: "Pub/Sub has fire-and-forget semantics: a message is delivered to subscribers connected at publish time only.", engine: "google" },
  tabCapture: { title: "chrome.tabCapture API reference", url: "https://developer.chrome.com/docs/extensions/reference/api/tabCapture", domain: "developer.chrome.com", snippet: "Use tabCapture.getMediaStreamId() from the service worker and pass the ID to an offscreen document to record audio.", engine: "google" },
  offscreen: { title: "Audio recording and screen capture", url: "https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture", domain: "developer.chrome.com", snippet: "Since Chrome 116 you can call getMediaStreamId in a service worker and consume the stream in an offscreen document.", engine: "bing" },
  whisperTurbo: { title: "openai/whisper-large-v3-turbo model card", url: "https://huggingface.co/openai/whisper-large-v3-turbo", domain: "huggingface.co", snippet: "A pruned version of large-v3 with 4 decoder layers instead of 32; much faster with a minor quality drop.", engine: "duckduckgo" },
  fasterWhisper: { title: "faster-whisper: CTranslate2 reimplementation of Whisper", url: "https://github.com/SYSTRAN/faster-whisper", domain: "github.com", snippet: "Up to 4 times faster than openai/whisper for the same accuracy while using less memory; supports int8 on CPU.", engine: "google" },
  gdpr: { title: "Art. 6 GDPR: Lawfulness of processing", url: "https://gdpr-info.eu/art-6-gdpr/", domain: "gdpr-info.eu", snippet: "Processing shall be lawful only if the data subject has given consent or processing is necessary for a contract or legitimate interest.", engine: "google" },
  wcag: { title: "Understanding Success Criterion 1.4.3: Contrast (Minimum)", url: "https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum", domain: "w3.org", snippet: "The visual presentation of text has a contrast ratio of at least 4.5:1, except large text which needs 3:1.", engine: "bing" },
  p95: { title: "Tail latency: why the p99 matters", url: "https://brooker.co.za/blog/2021/04/19/latency.html", domain: "brooker.co.za", snippet: "Averages hide the experience of the slowest requests; fan-out systems amplify tail latency.", engine: "duckduckgo" },
  searxng: { title: "SearXNG settings.yml reference", url: "https://docs.searxng.org/admin/settings/settings.html", domain: "docs.searxng.org", snippet: "Enable the json output format under search.formats to use the API from other programs.", engine: "google" },
  paris: { title: "Paris", url: "https://en.wikipedia.org/wiki/Paris", domain: "en.wikipedia.org", snippet: "Paris is the capital and largest city of France, with an estimated population of 2.1 million residents.", engine: "wikipedia" },
} satisfies Record<string, Omit<Source, "index" | "score">>;

type SrcKey = keyof typeof SRC;
export function src(keys: SrcKey[], scores: number[] = []): Source[] {
  return keys.map((k, i) => ({ ...SRC[k], index: i + 1, score: scores[i] ?? Math.max(0.42, 0.93 - i * 0.11) }));
}

// ------------------------------------------------------------------ meetings

function base(partial: Partial<Meeting> & Pick<Meeting, "id" | "title" | "platform" | "status">): Meeting {
  return {
    url: partial.platform === "teams" ? "https://teams.microsoft.com/l/meetup-join/19%3ameeting" : `https://meet.google.com/${partial.id.slice(0, 3)}-wqxz-${partial.id.slice(-3)}`,
    mode: "bot",
    bot_name: "Lumi",
    status_detail: "",
    language: "en",
    translate_to: "",
    response_policy: "auto",
    voice_replies: true,
    chat_replies: true,
    post_translations: false,
    participants: [],
    created_at: iso(Date.now()),
    started_at: null,
    ended_at: null,
    summary: null,
    ...partial,
  };
}

const ROADMAP_SUMMARY: Summary = {
  title: "Q1 roadmap review",
  overview:
    "The team agreed the Q1 scope: ship the Chrome extension as the default way to use Lumi, move live events to Redis Streams, and add semantic memory across meetings. Self-hosting on a single 8 GB machine stays a hard requirement, so the default model remains qwen3:4b and large models stay optional.",
  key_points: [
    "Extension mode removes the need for a bot account and works in meetings that block anonymous joins.",
    "Redis Streams replaces in-process pub/sub so several API workers can share live events.",
    "Semantic memory will index transcripts with nomic-embed-text and answer questions about past meetings.",
    "Answer latency is currently 2.1 s on average; the target for Q1 is under 1.5 s for cached searches.",
  ],
  decisions: [
    "The extension ships in the Chrome Web Store before the end of February.",
    "Suggest-for-approval becomes the default response policy for extension sessions.",
    "Whisper small stays the default; large-v3-turbo is offered for machines with a GPU.",
  ],
  action_items: [
    { owner: "Priya Raman", task: "Write the extension onboarding flow and the consent banner copy", due: "Jan 17" },
    { owner: "Sam Okafor", task: "Benchmark pgvector HNSW against IVFFlat on 2M transcript chunks", due: "Jan 20" },
    { owner: "Lena Fischer", task: "Move the WebSocket fan-out to Redis Streams with consumer groups", due: "Jan 24" },
    { owner: "Diego Alvarez", task: "Draft the privacy page: retention, consent and data deletion", due: "Jan 31" },
  ],
  open_questions: [
    "Do we need per-workspace encryption keys for transcripts at rest?",
    "Should the extension post answers into chat by default, or only after approval?",
  ],
  topics: ["Chrome extension", "Redis Streams", "Semantic memory", "Latency", "Privacy"],
};

const NORTHWIND_SUMMARY: Summary = {
  title: "Northwind onboarding call",
  overview:
    "Northwind's IT team walked through their deployment constraints. They run everything on-premises, need SSO in front of the dashboard, and want transcripts kept for 90 days. A pilot with 40 seats starts on the 3rd.",
  key_points: [
    "Northwind runs Microsoft Teams with anonymous join disabled, so they will use extension mode.",
    "Their GPU servers have NVIDIA L4 cards; Whisper large-v3-turbo fits comfortably.",
    "Legal requires a visible consent notice before any recording starts.",
  ],
  decisions: ["Pilot starts with 40 seats on the 3rd.", "Retention is set to 90 days for the pilot."],
  action_items: [
    { owner: "Marcus Lee", task: "Share the reverse-proxy config for SSO in front of the dashboard", due: "Friday" },
    { owner: "Priya Raman", task: "Send the deployment checklist and the GPU sizing guide", due: "Tomorrow" },
  ],
  open_questions: ["Will Northwind need German summaries for the Munich office?"],
  topics: ["Deployment", "SSO", "Retention", "Teams"],
};

const DESIGN_SUMMARY: Summary = {
  title: "Design critique: onboarding flow",
  overview:
    "Review of the new onboarding flow for the dashboard. The flow is clearer, but the consent step reads as a legal wall and the empty states need a single obvious action.",
  key_points: [
    "Step two (connect the extension) is where most testers hesitated.",
    "The dark theme passes WCAG AA contrast except for faint helper text.",
    "Empty states should offer one primary action, not three.",
  ],
  decisions: ["Faint text moves from #5f5d68 to a lighter gray on dark surfaces.", "The consent step gets a one-line summary above the full text."],
  action_items: [
    { owner: "Lena Fischer", task: "Prototype the condensed consent step", due: "Wed" },
    { owner: "Sam Okafor", task: "Audit contrast of helper text in both themes", due: "Thu" },
  ],
  open_questions: ["Should the test room be the first thing a new user sees?"],
  topics: ["Onboarding", "Accessibility", "Consent"],
};

const RETRO_SUMMARY: Summary = {
  title: "Incident retro: search latency",
  overview:
    "On Tuesday answer latency spiked to 9 s for about forty minutes. The cause was a SearXNG engine timing out while the cache was cold after a deploy. Retries and a shorter engine timeout fix the immediate issue.",
  key_points: [
    "p95 answer latency went from 2.8 s to 9.1 s between 14:05 and 14:47.",
    "The cache was flushed by the deploy, so every question hit SearXNG.",
    "One upstream engine held connections open for its full 10 s timeout.",
  ],
  decisions: ["Engine timeout drops to 4 s.", "The search cache survives deploys by living in Redis."],
  action_items: [
    { owner: "Lena Fischer", task: "Persist the search cache in Redis", due: "Next sprint" },
    { owner: "Diego Alvarez", task: "Add a p95 latency alert to the health page", due: "Next sprint" },
  ],
  open_questions: [],
  topics: ["Incident", "Latency", "SearXNG", "Caching"],
};

export function buildFixtures(now = Date.now()): MeetingFixture[] {
  const live = base({
    id: "a1f3c9d2",
    title: "Platform weekly sync",
    platform: "google_meet",
    mode: "extension",
    status: "in_meeting",
    response_policy: "suggest",
    voice_replies: false,
    translate_to: "en",
    participants: ["Priya Raman", "Sam Okafor", "Lena Fischer", "Diego Alvarez"],
    created_at: iso(now - 19 * MIN),
    started_at: iso(now - 18 * MIN),
  });

  return [
    {
      meeting: live,
      pace: 74,
      notes:
        "- Vector search: pgvector HNSW looks like the default for 2M chunks; Sam benchmarks next week.\n- Live events: Lena prefers Redis Streams over pub/sub because consumers can resume.\n- Extension: open question whether MV3 can capture tab audio without a visible tab.",
      lines: [
        ["Priya Raman", "Okay, let's get started. Three things today: vector search, the event bus, and the extension."],
        ["Sam Okafor", "On vector search, we're at about two million transcript chunks across the pilot workspaces."],
        ["Sam Okafor", "IVFFlat is fine for recall but the index needs a rebuild every time the distribution shifts."],
        ["Priya Raman", "Hey Lumi, does pgvector support HNSW indexes on Postgres 16?"],
        ["Lumi", "Yes. pgvector added HNSW indexes in version 0.5.0. They build slower than IVFFlat but give a better speed and recall trade-off. My take: for two million chunks HNSW is the better default.", { source: "assistant" }],
        ["Sam Okafor", "Good, that matches what I saw. I'll run the benchmark with m sixteen and ef construction sixty-four."],
        ["Lena Fischer", "For the event bus, I want to move off in-process pub/sub before we run more than one API worker."],
        ["Diego Alvarez", "¿Y si usamos Redis Streams en lugar de pub/sub?", { language: "es", translation: "What if we use Redis Streams instead of pub/sub?" }],
        ["Lena Fischer", "@Lumi what's the practical difference between Redis Streams and pub/sub for fan-out?", { source: "chat" }],
        ["Lumi", "Pub/Sub delivers a message only to subscribers that are connected at that moment. Streams persist messages and support consumer groups, so a worker that reconnects can resume. My take: Streams fit the dashboard and extension fan-out better.", { source: "assistant" }],
        ["Lena Fischer", "Right, that's the reason. If a dashboard tab reconnects it should catch up on what it missed."],
        ["Diego Alvarez", "Perfecto. Entonces lo dejamos para el próximo sprint.", { language: "es", translation: "Perfect. Then we leave it for the next sprint." }],
        ["Priya Raman", "Last thing, the extension. Lena, you looked into audio capture?"],
        ["Lena Fischer", "Does anyone know if Chrome MV3 lets extensions capture tab audio in the background?"],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Priya Raman",
          question: "Does pgvector support HNSW indexes on Postgres 16?",
          answer:
            "Yes. pgvector added HNSW indexes in version 0.5.0 [1][2]. HNSW builds slower than IVFFlat but gives a better speed-recall trade-off at query time [2]. Sensible starting parameters are m=16 and ef_construction=64 [3]. My take: for the two million chunks Sam mentioned, HNSW is the better default. Build the index after the bulk load to keep ingest fast.",
          status: "approved",
          sources: src(["pgvector", "pgvectorRelease", "hnswTuning"], [0.94, 0.88, 0.71]),
          used_search: true,
          grounded: true,
          latency_ms: 1840,
        },
        {
          channel: "chat",
          asked_by: "Lena Fischer",
          question: "What's the practical difference between Redis Streams and pub/sub for fan-out?",
          answer:
            "Pub/Sub has fire-and-forget semantics: a message only reaches subscribers that are connected when it is published [2]. Streams persist messages and support consumer groups, so a consumer that disconnects can resume where it left off [1]. My take: Streams fit the dashboard and extension fan-out better, because a tab that reconnects can catch up on missed events.",
          status: "approved",
          sources: src(["redisStreams", "redisPubsub"], [0.91, 0.86]),
          used_search: true,
          grounded: true,
          latency_ms: 2210,
        },
        {
          channel: "voice",
          asked_by: "Lena Fischer",
          question: "Does Chrome MV3 let extensions capture tab audio in the background?",
          answer:
            "Yes, through the chrome.tabCapture API combined with an offscreen document [1]. Since Chrome 116 the service worker can get a media stream ID and pass it to an offscreen document, which records the tab audio [2]. My take: this is the approach the extension should use, since it avoids keeping a visible recorder tab open.",
          status: "suggested",
          sources: src(["tabCapture", "offscreen"], [0.95, 0.83]),
          used_search: true,
          grounded: true,
          latency_ms: 1630,
        },
      ],
    },
    {
      meeting: base({
        id: "b7e21f04",
        title: "Q1 roadmap review",
        platform: "google_meet",
        status: "ended",
        participants: ["Priya Raman", "Sam Okafor", "Lena Fischer", "Diego Alvarez"],
        created_at: iso(now - 1 * DAY - 2 * HOUR),
        started_at: iso(now - 1 * DAY - 2 * HOUR),
        ended_at: iso(now - 1 * DAY - 2 * HOUR + 47 * MIN),
        summary: ROADMAP_SUMMARY,
      }),
      pace: 41,
      notes: "",
      lines: [
        ["Priya Raman", "Welcome everyone. The goal today is to lock the Q1 scope so we can plan sprints next week."],
        ["Priya Raman", "I'd like to start with the extension, since it changes how most people will use Lumi."],
        ["Lena Fischer", "The extension prototype works in Meet. It reads captions and chat, and streams tab audio to the server."],
        ["Lena Fischer", "The big win is that nobody needs a bot account, and it works in meetings that block anonymous joins."],
        ["Sam Okafor", "What about Teams? Their web client changes the DOM every few weeks."],
        ["Lena Fischer", "Teams is phase two. We start with Meet and keep the content script small so it's easy to patch."],
        ["Diego Alvarez", "From the privacy side, I need a visible consent notice before any audio leaves the browser."],
        ["Priya Raman", "Agreed, that's non-negotiable. Let's make require consent the default."],
        ["Sam Okafor", "Hey Lumi, how much faster is whisper large-v3-turbo than large-v3?"],
        ["Lumi", "Large-v3-turbo has 4 decoder layers instead of 32, which makes it several times faster with a small quality drop. My take: offer it as the GPU default.", { source: "assistant" }],
        ["Sam Okafor", "Then small stays the CPU default, and turbo is what we recommend on a GPU."],
        ["Priya Raman", "Next, the event bus. Lena?"],
        ["Lena Fischer", "Today live events go through in-process pub/sub, so we can't run more than one API worker."],
        ["Lena Fischer", "I want to move to Redis Streams with consumer groups. Reconnecting clients can resume from their last ID."],
        ["Diego Alvarez", "Does that make Redis a hard dependency for small installs?"],
        ["Lena Fischer", "No, single-process installs keep the in-memory bus. Redis kicks in when you set the URL."],
        ["Priya Raman", "Good. Third item, semantic memory across meetings."],
        ["Sam Okafor", "We embed transcript chunks with nomic-embed-text and store them in pgvector."],
        ["Sam Okafor", "Then you can ask what did we decide about pricing last month, and it cites the meeting."],
        ["Diego Alvarez", "Retention has to apply to the embeddings too, not just the transcript."],
        ["Sam Okafor", "Yes, deleting a meeting's memory removes notes and vectors but keeps the transcript if you want it."],
        ["Priya Raman", "And latency. Where are we?"],
        ["Lena Fischer", "Average answer latency is 2.1 seconds. Cached searches should get us under 1.5."],
        ["Priya Raman", "Let's make 1.5 seconds the Q1 target for cached questions."],
        ["Priya Raman", "Okay, decisions. The extension ships to the Chrome Web Store before the end of February."],
        ["Priya Raman", "Suggest-for-approval is the default for extension sessions, and whisper small stays the default."],
        ["Diego Alvarez", "One open question: do we need per-workspace encryption keys for transcripts at rest?"],
        ["Priya Raman", "Let's take that offline. Thanks everyone, I'll send the minutes."],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Sam Okafor",
          question: "How much faster is whisper large-v3-turbo than large-v3?",
          answer:
            "Whisper large-v3-turbo is a pruned version of large-v3 with 4 decoder layers instead of 32 [1]. That makes decoding several times faster with only a minor quality drop [1]. With faster-whisper and int8 it also runs well on CPU [2]. My take: offer turbo as the default on GPU machines and keep small as the CPU default.",
          status: "answered",
          sources: src(["whisperTurbo", "fasterWhisper"], [0.92, 0.74]),
          used_search: true,
          grounded: true,
          latency_ms: 2380,
        },
      ],
    },
    {
      meeting: base({
        id: "c42d8e17",
        title: "Northwind onboarding call",
        platform: "teams",
        mode: "extension",
        status: "ended",
        response_policy: "suggest",
        participants: ["Priya Raman", "Marcus Lee", "Hanna Berg"],
        created_at: iso(now - 2 * DAY - 5 * HOUR),
        started_at: iso(now - 2 * DAY - 5 * HOUR),
        ended_at: iso(now - 2 * DAY - 5 * HOUR + 32 * MIN),
        summary: NORTHWIND_SUMMARY,
      }),
      pace: 70,
      notes: "",
      lines: [
        ["Priya Raman", "Thanks for making time. Can you walk us through your environment?"],
        ["Marcus Lee", "Everything runs on-premises. We have Teams with anonymous join disabled."],
        ["Priya Raman", "Then extension mode is the right fit; it runs inside your own browser session."],
        ["Hanna Berg", "Legal needs a consent notice before recording. Is that configurable?"],
        ["Priya Raman", "Yes, require consent is on by default and shows a notice in the meeting chat."],
        ["Marcus Lee", "@Lumi does GDPR require consent for meeting transcription, or is legitimate interest enough?", { source: "chat" }],
        ["Lumi", "GDPR allows several lawful bases, including consent and legitimate interest. My take: ask your DPO; consent is the safer default.", { source: "assistant" }],
        ["Hanna Berg", "We'll go with consent and 90-day retention for the pilot."],
      ],
      interactions: [
        {
          channel: "chat",
          asked_by: "Marcus Lee",
          question: "Does GDPR require consent for meeting transcription, or is legitimate interest enough?",
          answer:
            "GDPR allows processing under several lawful bases, including consent and legitimate interest [1]. Which one applies depends on your purpose and a balancing test that you document [1]. My take: I can't give legal advice, so check with your data protection officer; consent with a clear notice is the safer default for recordings.",
          status: "approved",
          sources: src(["gdpr"], [0.89]),
          used_search: true,
          grounded: true,
          latency_ms: 2950,
        },
      ],
    },
    {
      meeting: base({
        id: "d93a0b55",
        title: "Design critique: onboarding flow",
        platform: "google_meet",
        mode: "extension",
        status: "ended",
        translate_to: "de",
        participants: ["Lena Fischer", "Sam Okafor", "Jonas Weber"],
        created_at: iso(now - 3 * DAY - 1 * HOUR),
        started_at: iso(now - 3 * DAY - 1 * HOUR),
        ended_at: iso(now - 3 * DAY - 1 * HOUR + 28 * MIN),
        summary: DESIGN_SUMMARY,
      }),
      pace: 80,
      notes: "",
      lines: [
        ["Lena Fischer", "Let's look at step two, connecting the extension.", { translation: "Schauen wir uns Schritt zwei an, die Verbindung der Erweiterung." }],
        ["Jonas Weber", "Testers paused here. The token instructions feel technical.", { translation: "Die Tester haben hier gezögert. Die Token-Anleitung wirkt technisch." }],
        ["Sam Okafor", "Hey Lumi, what contrast ratio does WCAG AA require for body text?"],
        ["Lumi", "WCAG AA requires at least 4.5 to 1 for normal text and 3 to 1 for large text.", { source: "assistant" }],
        ["Lena Fischer", "Then our faint helper text fails on dark surfaces. Let's lighten it.", { translation: "Dann fällt unser blasser Hilfetext auf dunklen Flächen durch. Machen wir ihn heller." }],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Sam Okafor",
          question: "What contrast ratio does WCAG AA require for body text?",
          answer:
            "WCAG 2.2 success criterion 1.4.3 requires a contrast ratio of at least 4.5:1 for normal text [1]. Large text, 18 pt or 14 pt bold, needs at least 3:1 [1]. My take: the faint helper gray on the dark surface is below 4.5:1, so it should only be used for decorative labels.",
          status: "answered",
          sources: src(["wcag"], [0.96]),
          used_search: true,
          grounded: true,
          latency_ms: 1490,
        },
      ],
    },
    {
      meeting: base({
        id: "e1b6c720",
        title: "Incident retro: search latency",
        platform: "google_meet",
        status: "ended",
        participants: ["Lena Fischer", "Diego Alvarez", "Priya Raman"],
        created_at: iso(now - 4 * DAY - 3 * HOUR),
        started_at: iso(now - 4 * DAY - 3 * HOUR),
        ended_at: iso(now - 4 * DAY - 3 * HOUR + 36 * MIN),
        summary: RETRO_SUMMARY,
      }),
      pace: 90,
      notes: "",
      lines: [
        ["Diego Alvarez", "Timeline first: latency jumped at 14:05, right after the deploy."],
        ["Lena Fischer", "The deploy flushed the search cache, so every question went to SearXNG."],
        ["Priya Raman", "Hey Lumi, how do I enable the JSON format in SearXNG?"],
        ["Lumi", "Add json to search.formats in settings.yml and restart SearXNG.", { source: "assistant" }],
        ["Diego Alvarez", "And one engine was holding connections for the full ten seconds."],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Priya Raman",
          question: "How do I enable the JSON format in SearXNG?",
          answer:
            "Add json to the formats list under the search section of settings.yml, then restart SearXNG [1]. The API then answers requests with format=json [1].",
          status: "answered",
          sources: src(["searxng", "p95"], [0.93, 0.41]),
          used_search: true,
          grounded: true,
          latency_ms: 2760,
        },
      ],
    },
    {
      meeting: base({
        id: "f5c8a391",
        title: "Test room",
        platform: "mock_meet",
        url: "http://localhost:8000/mock/meet/5c8a",
        status: "ended",
        participants: ["Alex"],
        created_at: iso(now - 5 * DAY - 2 * HOUR),
        started_at: iso(now - 5 * DAY - 2 * HOUR),
        ended_at: iso(now - 5 * DAY - 2 * HOUR + 6 * MIN),
      }),
      pace: 30,
      notes: "",
      lines: [
        ["Alex", "Hey Lumi, what is the capital of France?"],
        ["Lumi", "Paris is the capital of France.", { source: "assistant" }],
      ],
      interactions: [
        {
          channel: "voice",
          asked_by: "Alex",
          question: "What is the capital of France?",
          answer: "Paris is the capital and largest city of France [1].",
          status: "answered",
          sources: src(["paris"], [0.97]),
          used_search: true,
          grounded: true,
          latency_ms: 1210,
        },
      ],
    },
    {
      meeting: base({
        id: "0a7d4e62",
        title: "Sprint planning",
        platform: "teams",
        status: "failed",
        status_detail: "Not admitted from the lobby within 5 minutes",
        created_at: iso(now - 5 * DAY - 6 * HOUR),
        started_at: null,
      }),
      pace: 30,
      notes: "",
      lines: [],
      interactions: [],
    },
    {
      meeting: base({
        id: "9b3e5f18",
        title: "Data platform office hours",
        platform: "google_meet",
        status: "ended",
        participants: ["Sam Okafor", "Aiko Tanaka"],
        created_at: iso(now - 6 * DAY - 4 * HOUR),
        started_at: iso(now - 6 * DAY - 4 * HOUR),
        ended_at: iso(now - 6 * DAY - 4 * HOUR + 24 * MIN),
      }),
      pace: 60,
      notes: "",
      lines: [
        ["Aiko Tanaka", "Can we tune ef_search per query, or is it global?"],
        ["Sam Okafor", "It's a session setting, so you can set it per transaction."],
      ],
      interactions: [],
    },
  ];
}

export function buildDetail(f: MeetingFixture): MeetingDetail {
  const m = f.meeting;
  const start = new Date(m.started_at ?? m.created_at).getTime();
  let n = 0;
  const segments: Segment[] = f.lines.map(([speaker, text, extra], i) => {
    const offset = i * f.pace + (i % 3) * 2;
    n++;
    return {
      id: idFor(m.id) * 1000 + n,
      meeting_id: m.id,
      created_at: iso(start + offset * 1000),
      offset_s: offset,
      duration_s: Math.min(12, 2 + text.length / 16),
      speaker,
      source: extra?.source ?? "audio",
      text,
      language: extra?.language ?? (m.language || "en"),
      translation: extra?.translation ?? "",
    };
  });
  const interactions: Interaction[] = f.interactions.map((it, i) => {
    const seg = segments.find((s) => s.text.toLowerCase().includes(it.question.slice(0, 18).toLowerCase()));
    const at = seg ? new Date(seg.created_at).getTime() + 2000 : start + (i + 1) * 60_000;
    return { ...it, id: idFor(m.id) * 100 + i + 1, meeting_id: m.id, created_at: iso(at) };
  });
  return { meeting: m, segments, interactions, notes: f.notes, live: m.status === "in_meeting", diagnostics: null };
}

function idFor(id: string): number {
  return (parseInt(id.slice(0, 4), 16) % 900) + 100;
}

// ------------------------------------------------------------------ searches, activity, stats

export function buildSearches(details: MeetingDetail[]): SearchRecord[] {
  const out: SearchRecord[] = [];
  let id = 5000;
  for (const d of details)
    for (const it of d.interactions) {
      if (!it.used_search) continue;
      out.push({
        id: id++,
        meeting_id: d.meeting.id,
        created_at: new Date(new Date(it.created_at).getTime() - 1500).toISOString(),
        query: it.question.replace(/\?$/, ""),
        cached: id % 3 === 0,
        latency_ms: id % 3 === 0 ? 14 + (id % 7) : 620 + ((id * 137) % 900),
        results: [
          ...it.sources,
          { index: it.sources.length + 1, title: "Discussion thread", url: `https://news.ycombinator.com/item?id=${38000000 + id}`, domain: "news.ycombinator.com", snippet: "Community discussion with benchmarks and caveats.", score: 0.33, engine: "duckduckgo" },
        ],
      });
    }
  const now = Date.now();
  const extra: [string, number, boolean][] = [
    ["postgres 17 release date", 2 * 3600, false],
    ["piper tts voices license", 26 * 3600, true],
    ["ollama keep_alive default", 50 * 3600, false],
    ["silero vad threshold recommended", 74 * 3600, false],
  ];
  for (const [q, ago, cached] of extra)
    out.push({
      id: id++,
      meeting_id: null,
      created_at: iso(now - ago * 1000),
      query: q,
      cached,
      latency_ms: cached ? 11 : 840,
      results: [
        { index: 1, title: `${q} - documentation`, url: `https://docs.example.org/${q.replace(/\s+/g, "-")}`, domain: "docs.example.org", snippet: "Reference documentation page.", score: 0.81, engine: "google" },
        { index: 2, title: `${q} - Q&A`, url: `https://stackoverflow.com/questions/${77000000 + id}`, domain: "stackoverflow.com", snippet: "Accepted answer with a worked example.", score: 0.64, engine: "bing" },
      ],
    });
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export interface PipelineStep {
  agent: string;
  action: string;
  detail: string;
  duration_ms: number;
  status?: Activity["status"];
}

export function pipeline(question: string, asker: string, opts: { voice?: boolean; cached?: boolean; sources?: number } = {}): PipelineStep[] {
  const n = opts.sources ?? 3;
  return [
    { agent: "listening", action: "Speech detected", detail: `${asker} · 3.4 s of audio`, duration_ms: 3400 },
    { agent: "transcription", action: "Transcribed segment", detail: `whisper small · ${question.split(" ").length} words`, duration_ms: 412 },
    { agent: "intent", action: "Question for the assistant", detail: `"${question}"`, duration_ms: 38 },
    { agent: "coordinator", action: "Routed to research", detail: "needs fresh facts · policy suggest", duration_ms: 4 },
    { agent: "context", action: "Retrieved meeting context", detail: "last 12 lines + 3 memory chunks", duration_ms: 61 },
    opts.cached
      ? { agent: "research", action: "Search cache hit", detail: `${n + 2} results`, duration_ms: 12 }
      : { agent: "research", action: "Web search", detail: `SearXNG · ${n + 3} results, read ${n} pages`, duration_ms: 1180 },
    { agent: "answer", action: "Drafted answer", detail: `qwen3:4b · ${n} citations · grounded`, duration_ms: 1340 },
    opts.voice
      ? { agent: "voice", action: "Synthesised reply", detail: "piper en_US-ljspeech-medium · 6.2 s audio", duration_ms: 380 }
      : { agent: "voice", action: "Voice reply skipped", detail: "voice replies are off for this meeting", duration_ms: 0, status: "skipped" },
    { agent: "memory", action: "Stored interaction", detail: "2 chunks embedded with nomic-embed-text", duration_ms: 95 },
  ];
}

export function buildActivity(details: MeetingDetail[]): Activity[] {
  const out: Activity[] = [];
  let id = 90000;
  for (const d of details) {
    for (const it of d.interactions) {
      const steps = pipeline(it.question, it.asked_by, { voice: d.meeting.voice_replies, cached: it.latency_ms < 1500, sources: it.sources.length });
      let t = new Date(it.created_at).getTime() - steps.reduce((a, s) => a + s.duration_ms, 0);
      for (const s of steps) {
        t += s.duration_ms;
        out.push({ id: id++, meeting_id: d.meeting.id, created_at: iso(t), status: s.status ?? "ok", ...s });
      }
    }
    for (const s of d.segments.filter((x) => x.translation).slice(0, 4))
      out.push({ id: id++, meeting_id: d.meeting.id, created_at: iso(new Date(s.created_at).getTime() + 700), agent: "translation", action: `Translated ${s.language || "line"} → ${d.meeting.translate_to || "en"}`, detail: s.text.slice(0, 64), duration_ms: 290, status: "ok" });
    if (d.meeting.summary && d.meeting.ended_at)
      out.push({ id: id++, meeting_id: d.meeting.id, created_at: d.meeting.ended_at, agent: "summary", action: "Wrote minutes", detail: `${d.meeting.summary.action_items.length} action items, ${d.meeting.summary.decisions.length} decisions`, duration_ms: 6420, status: "ok" });
  }
  const retro = details.find((d) => d.meeting.id === "e1b6c720");
  if (retro)
    out.push({ id: id++, meeting_id: retro.meeting.id, created_at: iso(new Date(retro.meeting.started_at!).getTime() + 4 * 60000), agent: "research", action: "Search engine timed out", detail: "SearXNG engine 'qwant' exceeded 4 s; answered from 2 other engines", duration_ms: 4000, status: "error" });
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function lastSevenDays(details: MeetingDetail[]) {
  const days: { date: string; meetings: number; questions: number }[] = [];
  const pad = [[3, 9], [5, 14], [2, 6], [6, 21], [4, 12], [1, 3], [3, 11]];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY);
    const date = d.toISOString().slice(0, 10);
    const own = details.filter((x) => x.meeting.created_at.slice(0, 10) === date);
    days.push({
      date,
      meetings: pad[6 - i][0] + own.length,
      questions: pad[6 - i][1] + own.reduce((a, x) => a + x.interactions.length, 0),
    });
  }
  return days;
}

// ------------------------------------------------------------------ settings, models, health

export { DEFAULT_SETTINGS } from "../defaults";

export function buildModels(): Models {
  const d = (days: number) => iso(Date.now() - days * DAY);
  return {
    llm: {
      current: "qwen3:4b",
      available: [
        { name: "qwen3:4b", size: 2_620_000_000, modified_at: d(12) },
        { name: "qwen3:8b", size: 5_230_000_000, modified_at: d(9) },
        { name: "llama3.2:3b", size: 2_020_000_000, modified_at: d(30) },
        { name: "gemma3:4b", size: 3_340_000_000, modified_at: d(21) },
        { name: "nomic-embed-text:latest", size: 274_000_000, modified_at: d(40) },
      ],
    },
    embedding: { current: "nomic-embed-text" },
    whisper: { current: "small", options: ["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"] },
    tts: { current: "piper", voices: ["en_US-ljspeech-medium", "en_US-amy-medium", "en_GB-alba-medium", "de_DE-thorsten-medium", "es_ES-davefx-medium"] },
  };
}

export function buildHealth(active: number): Health {
  return {
    ok: true,
    version: "2.0.0",
    llm: { ok: true, backend: "ollama", model: "qwen3:4b", url: "http://ollama:11434", available_models: ["qwen3:4b", "qwen3:8b", "llama3.2:3b", "gemma3:4b"] },
    embedding: { ok: true, backend: "ollama", model: "nomic-embed-text", dimensions: 768 },
    search: { ok: true, url: "http://searxng:8080", engines: 7 },
    stt: { ok: true, backend: "faster-whisper", model: "small", loaded: true, device: "cpu", compute_type: "int8" },
    vad: { ok: true, backend: "silero", threshold_db: -42 },
    tts: { ok: true, backend: "piper", voice: "en_US-ljspeech-medium" },
    database: { ok: true, backend: "sqlite", detail: "data/lumi.db · 48.2 MB" },
    redis: { ok: false, url: "redis://redis:6379/0", error: "Connection refused (redis:6379). Falling back to the in-process event bus." },
    bots: { active, limit: 4 },
  };
}

// ------------------------------------------------------------------ companion (v2)

/** Recent meetings Lumi noticed, newest first. The first one is still waiting for an answer. */
export function buildDetections(now = Date.now()): Detection[] {
  const at = (msAgo: number) => iso(now - msAgo);
  return [
    { id: "det-7c1e", app: "google_meet", source: "extension", title: "Customer call: Northwind onboarding", url: "https://meet.google.com/kfp-qwzt-rvn", decision: "ask", reason: "Your default: always ask", created_at: at(40_000), expires_at: iso(now + 20 * MIN), status: "pending", meeting_id: null },
    { id: "det-5a90", app: "teams", source: "calendar", title: "Design review", url: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_design", decision: "join", reason: "On your calendar", created_at: at(2 * HOUR + 4 * MIN), expires_at: at(2 * HOUR + 3 * MIN), status: "joined", meeting_id: null },
    { id: "det-3b24", app: "zoom", source: "desktop", title: "1:1 with Sam", url: "", decision: "ask", reason: "Your default: always ask", created_at: at(5 * HOUR), expires_at: at(5 * HOUR - 45_000), status: "declined", meeting_id: null },
    { id: "det-1f6d", app: "slack", source: "desktop", title: "Huddle in #release", url: "", decision: "ignore", reason: "Your setting for Slack huddles: never join", created_at: at(DAY + 2 * HOUR), expires_at: at(DAY + 2 * HOUR), status: "declined", meeting_id: null },
    { id: "det-0e88", app: "google_meet", source: "desktop", title: "Q1 roadmap review", url: "https://meet.google.com/abc-defg-hij", decision: "quiet", reason: "Joined quietly while you were presenting", created_at: at(DAY + 5 * HOUR), expires_at: at(DAY + 5 * HOUR), status: "joined", meeting_id: null },
  ];
}

/** A detection that the demo "notices" a few seconds after the dashboard opens, to show the live prompt. */
export function demoIncomingDetection(now = Date.now()): Detection {
  return { id: `det-${Math.random().toString(16).slice(2, 6)}`, app: "zoom", source: "desktop", title: "Weekly product sync", url: "", decision: "ask", reason: "Your default: always ask", created_at: iso(now), expires_at: iso(now + 45_000), status: "pending", meeting_id: null };
}

/** First-run setup. `ready: false` shows the setup banner (open the demo with `&setup=1`). */
export function buildSetup(ready: boolean, profile: "standard" | "light" = "standard"): SetupStatus {
  const light = profile === "light";
  const comps: SetupStatus["components"] = [
    { id: "runtime", name: "Lumi engine", description: "Runs everything on this computer", size_bytes: 38_000_000, status: "ready", downloaded_bytes: 38_000_000 },
    { id: "llm", name: "Language model", description: "Understands questions and writes answers and notes", size_bytes: light ? 1_280_000_000 : 2_500_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "whisper", name: "Speech recognition", description: "Turns what people say into text", size_bytes: light ? 148_000_000 : 488_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "embedding", name: "Meeting memory", description: "Finds things said in earlier meetings", size_bytes: 140_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "voice", name: "Voice", description: "Lets Lumi answer out loud", size_bytes: 63_000_000, status: "missing", downloaded_bytes: 0 },
    { id: "vad", name: "Speech detection", description: "Notices when someone starts and stops talking", size_bytes: 2_300_000, status: "ready", downloaded_bytes: 2_300_000 },
  ];
  return {
    ready,
    profile,
    disk_free_bytes: 118_400_000_000,
    components: ready ? comps.map((c) => ({ ...c, status: "ready", downloaded_bytes: c.size_bytes })) : comps,
  };
}

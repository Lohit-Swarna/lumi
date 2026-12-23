/**
 * Types for every object in docs/architecture/interfaces.md (the API contract).
 * JSON is snake_case; times are ISO 8601 UTC strings.
 */

export type MeetingStatus =
  | "pending"
  | "launching"
  | "joining"
  | "waiting_admission"
  | "in_meeting"
  | "ending"
  | "ended"
  | "failed";

export type Platform = "google_meet" | "teams" | "mock_meet" | "mock_teams" | "unknown";
export type MeetingMode = "bot" | "extension";
export type ResponsePolicy = "auto" | "suggest" | "silent";

export interface ActionItem {
  owner: string;
  task: string;
  due: string;
}

export interface Summary {
  title: string;
  overview: string;
  key_points: string[];
  decisions: string[];
  action_items: ActionItem[];
  open_questions: string[];
  /** Newer backends only. */
  topics?: string[];
}

export interface Meeting {
  id: string;
  title: string;
  url: string;
  platform: Platform | string;
  /** Newer backends only; older ones only run bots. */
  mode?: MeetingMode;
  bot_name: string;
  status: MeetingStatus;
  status_detail: string;
  language: string;
  translate_to: string;
  response_policy?: ResponsePolicy;
  voice_replies: boolean;
  chat_replies: boolean;
  post_translations: boolean;
  participants?: string[];
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  summary: Summary | null;
}

export type SegmentSource = "audio" | "chat" | "assistant";

export interface Segment {
  id: number;
  meeting_id: string;
  created_at: string;
  offset_s: number;
  duration_s: number;
  speaker: string;
  source: SegmentSource;
  text: string;
  language: string;
  translation: string;
}

export interface Source {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  score?: number;
  engine?: string;
}

export type InteractionChannel = "voice" | "chat" | "dashboard" | "extension";
export type InteractionStatus = "answered" | "suggested" | "approved" | "dismissed";

export interface Interaction {
  id: number;
  meeting_id: string;
  created_at: string;
  channel: InteractionChannel | string;
  asked_by: string;
  question: string;
  answer: string;
  status?: InteractionStatus;
  sources: Source[];
  used_search: boolean;
  grounded?: boolean;
  latency_ms: number;
}

export interface MeetingDetail {
  meeting: Meeting;
  segments: Segment[];
  interactions: Interaction[];
  notes: string;
  live: boolean;
  diagnostics: Record<string, unknown> | null;
}

export interface SearchRecord {
  id: number | string;
  meeting_id: string | null;
  created_at: string;
  query: string;
  cached: boolean;
  latency_ms: number;
  results: Source[];
}

export interface SourceAggregate {
  url: string;
  title: string;
  domain: string;
  times_cited: number;
  last_cited_at: string;
  meetings: string[];
}

export const AGENTS = [
  "coordinator",
  "listening",
  "transcription",
  "context",
  "intent",
  "research",
  "answer",
  "translation",
  "voice",
  "memory",
  "summary",
] as const;
export type AgentName = (typeof AGENTS)[number];
export type ActivityStatus = "ok" | "error" | "skipped";

export interface Activity {
  id: number | string;
  meeting_id: string | null;
  created_at: string;
  agent: AgentName | string;
  action: string;
  detail: string;
  duration_ms: number;
  status: ActivityStatus;
}

export interface DayStat {
  date: string;
  meetings: number;
  questions: number;
}

export interface Stats {
  meetings_total: number;
  meetings_live: number;
  minutes_transcribed: number;
  questions_answered: number;
  searches: number;
  avg_answer_latency_ms: number;
  last_7_days: DayStat[];
}

export interface Settings {
  assistant: { bot_name: string; response_policy: ResponsePolicy; voice_replies: boolean; chat_replies: boolean };
  models: {
    llm_model: string;
    embedding_model: string;
    whisper_model: string;
    whisper_device: string;
    tts_backend: string;
    piper_voice: string;
  };
  audio: { vad_engine: "silero" | "energy"; vad_threshold_db: number; vad_silence_ms: number };
  language: { spoken_language: string; translate_to: string; post_translations: boolean; summary_language: string };
  privacy: { retention_days: number; require_consent: boolean };
  search: { results: number; pages_to_read: number; cache_ttl_s: number; safe_search: number };
}

/** A recursive partial, used for PUT /api/settings (the server deep-merges). */
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };
export type SettingsPatch = DeepPartial<Settings>;

export interface ModelInfo {
  name: string;
  size: number;
  modified_at: string;
}

export interface Models {
  llm: { current: string; available: ModelInfo[] };
  embedding: { current: string };
  whisper: { current: string; options: string[] };
  tts: { current: string; voices: string[] };
}

export interface ModelPull {
  name: string;
  status: string;
  completed: number;
  total: number;
}

/** One component in GET /api/health. Older backends send fewer keys; unknown keys are tolerated. */
export interface HealthComponent {
  ok: boolean;
  backend?: string;
  model?: string;
  error?: string;
  url?: string;
  voice?: string;
  loaded?: boolean;
  detail?: string;
  fix?: string;
  available_models?: string[];
  [key: string]: unknown;
}

export interface Health {
  ok: boolean;
  version?: string;
  llm?: HealthComponent;
  embedding?: HealthComponent;
  search?: HealthComponent;
  stt?: HealthComponent;
  vad?: HealthComponent;
  tts?: HealthComponent;
  database?: HealthComponent;
  redis?: HealthComponent;
  bots?: { active: number; limit: number; ok?: boolean; [key: string]: unknown };
  [key: string]: unknown;
}

export interface PublicConfig {
  app_name: string;
  default_bot_name: string;
  model: string;
  whisper_model: string;
  auth: boolean;
}

export interface AuthStatus {
  auth_required: boolean;
  password_login: boolean;
}

export interface LoginResult {
  token: string;
  expires_at: string;
}

export interface AskResult {
  answer: string;
  sources: Source[];
  used_search: boolean;
  latency_ms: number;
  spoken?: string;
  action?: string;
  error?: string | null;
  interaction?: Interaction;
}

export interface StartMeetingBody {
  url: string;
  bot_name?: string;
  language?: string;
  translate_to?: string;
  voice_replies?: boolean;
  chat_replies?: boolean;
  post_translations?: boolean;
  response_policy?: ResponsePolicy;
}

export type ExportFormat = "md" | "txt" | "srt" | "json";

// ------------------------------------------------------------------ live events

export interface ThinkingData { question: string; asker: string; channel: string }
export interface ProgressData { question: string; stage: string }
export interface SpeakingData { text: string; duration_s: number }

export type LiveEvent =
  | { type: "status"; meeting_id: string; data: Meeting }
  | { type: "segment"; meeting_id: string; data: Segment }
  | { type: "segment_update"; meeting_id: string; data: Segment }
  | { type: "thinking"; meeting_id: string; data: ThinkingData }
  | { type: "progress"; meeting_id: string; data: ProgressData }
  | { type: "interaction"; meeting_id: string; data: Interaction }
  | { type: "suggestion"; meeting_id: string; data: Interaction }
  | { type: "notes"; meeting_id: string; data: { notes: string } }
  | { type: "summary"; meeting_id: string; data: Summary }
  | { type: "activity"; meeting_id: string; data: Activity }
  | { type: "speaking"; meeting_id: string; data: SpeakingData }
  | { type: "error"; meeting_id: string; data: { message: string } }
  | { type: "model_pull"; meeting_id: string; data: ModelPull }
  | { type: "ping"; meeting_id: string; data: unknown };

export type LiveEventType = LiveEvent["type"];

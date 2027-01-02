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
export type MeetingMode = "bot" | "extension" | "local";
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
  // ---- v3 additions (newer backends only; see "Meeting object additions")
  /** Running notes in markdown (also at the top level of MeetingDetail). */
  notes?: string;
  /** True after a person edited the notes: Lumi stops rewriting them. */
  notes_locked?: boolean;
  action_items?: WorkItem[];
  /** Participants Lumi counts as outside guests. */
  guests?: string[];
  guest_mode?: GuestMode;
  tool_grants?: Record<string, ToolGrant>;
}

/** v4 adds "screen": a description of the shared screen (the picture itself is not kept). */
export type SegmentSource = "audio" | "chat" | "assistant" | "screen";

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
  /** v3: filled in by `normalizeDetail` from here or from `meeting` (the contract puts them on the meeting dict). */
  notes_locked?: boolean;
  action_items?: WorkItem[];
}

// ------------------------------------------------------------------ v3: work like Claude Meetings

/** A live, editable action item (meeting.action_items). Named WorkItem to keep it apart from Summary's ActionItem. */
export interface WorkItem {
  id: string;
  text: string;
  owner: string;
  due: string;
  done: boolean;
  source: "lumi" | "you";
  edited: boolean;
}

export type GuestMode = "notes_only" | "allow" | "stay_out";
export type ToolGrant = "once" | "meeting" | "always" | "deny";
export type ToolPolicy = "ask" | "allow" | "never";

export type ArtifactKind = "doc" | "whiteboard";
export type ArtifactStatus = "drafting" | "ready" | "failed";

export interface BoardNote {
  id: string;
  text: string;
  x: number;
  y: number;
  color: string;
  group: string;
}

export interface DocContent { markdown: string }
export interface BoardContent { notes: BoardNote[]; groups: string[] }

export interface Artifact {
  id: string;
  meeting_id: string;
  kind: ArtifactKind;
  title: string;
  status: ArtifactStatus;
  request: string;
  requested_by: string;
  created_at: string;
  updated_at: string;
  version: number;
  error: string;
  content: Partial<DocContent & BoardContent>;
}

/** v4: what Lumi asks the owner's OK for. */
export type ApprovalTool = "web_search" | "create_doc" | "create_board" | "share_recap";

export interface ToolApproval {
  id: string;
  meeting_id: string;
  tool: ApprovalTool | string;
  question: string;
  query: string;
  asker: string;
  channel: string;
  expires_at: string;
  status?: string;
  decision?: ToolGrant | null;
}

export interface Recap { text: string; posted: boolean }

export interface MemoryCitation {
  index: number;
  meeting_id: string;
  title: string;
  date: string;
  offset_s: number | null;
  quote: string;
}

export interface MemoryAnswer {
  answer: string;
  citations: MemoryCitation[];
  /** The contract leaves the shape open: a count or the list of meeting ids searched. */
  searched_meetings: number | string[];
}

export type EventChoice = "auto" | "join" | "skip";

/** One upcoming event in GET /api/companion/calendar (`upcoming`). */
export interface CalendarEvent {
  uid?: string;
  key: string;
  title: string;
  start: string;
  end?: string;
  url?: string | null;
  app?: string;
  attendees?: string[];
  has_guests?: boolean;
  lumi?: EventChoice;
}

export interface CalendarStatus {
  calendars?: { index: number; host: string; ok: boolean; fetched_at?: string | null; error?: string }[];
  /** Older servers send a count here; the event list is `upcoming`. */
  events?: number | CalendarEvent[];
  upcoming?: CalendarEvent[];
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
  privacy: { retention_days: number; require_consent: boolean; crash_reports?: "not_asked" | "on" | "off" };
  search: { results: number; pages_to_read: number; cache_ttl_s: number; safe_search: number };
  /** v2 (Lumi desktop companion). Older servers omit it; the client fills in the documented defaults. */
  companion: CompanionSettings;
  /** v3: tool approvals. */
  tools: { web_search: ToolPolicy; approval_timeout_s: number };
  /** v3: outside guests. */
  guests: { mode: GuestMode; team_domains: string[]; team_names: string[] };
  /** v4: how Lumi behaves as its own participant in a call. */
  bot: BotSettings;
  /** v4: remember earlier meetings with the same people. */
  memory: { cross_meeting: boolean };
}

export interface BotSettings {
  /** Wait in the lobby up to this long for someone to let Lumi in. */
  admission_timeout_s: number;
  /** Leave after this many hours at most. */
  max_duration_h: number;
  /** Leave when Lumi has been alone this long. */
  alone_timeout_s: number;
  headless: boolean;
}

// ------------------------------------------------------------------ v4: accounts, search, recap email

export type AccountProvider = "google" | "github" | "microsoft" | "claude";

export interface Account {
  provider: AccountProvider | string;
  sub?: string;
  email: string;
  name: string;
  picture?: string;
}

/** GET /api/account (no tokens). */
export interface AccountStatus {
  account: Account | null;
  calendar: { connected: boolean; provider?: string | null; last_sync?: string | null; error?: string | null };
}

/** WS `screen_description`: the engine sends `{text, segment_id, asked_by}` after the `segment` (source "screen"). */
export interface ScreenDescription {
  text?: string;
  description?: string;
  segment_id?: number;
  segment?: Segment;
  asked_by?: string;
}

export type SearchKind = "transcript" | "notes" | "action_item" | "doc";

/** One hit of GET /api/search. */
export interface SearchHit {
  meeting_id: string;
  title: string;
  date: string;
  kind: SearchKind | string;
  offset_s: number | null;
  snippet: string;
}

/** GET /api/meetings/{id}/recap-email: the user sends it from their own mail. */
export interface RecapEmail {
  to: string[];
  subject: string;
  body: string;
  compose: { gmail: string; outlook: string; mailto: string };
}

// ------------------------------------------------------------------ v2: companion (join permissions)

/** Global join policy (settings.companion.join_policy). */
export type JoinPolicy = "ask" | "auto" | "calendar" | "quiet" | "never";
/** Per-app override (settings.companion.apps.<app>). */
export type AppPolicy = "inherit" | "ask" | "auto" | "quiet" | "never";
export type CompanionApp = "google_meet" | "teams" | "zoom" | "webex" | "slack" | "other";
/** v3 adds "auto" (the default): a visible participant for Google Meet / Teams links, otherwise listening on this computer. */
export type JoinMode = "auto" | "listen_local" | "participant_bot";

export interface CompanionSettings {
  join_policy: JoinPolicy;
  join_mode: JoinMode;
  apps: Record<CompanionApp, AppPolicy>;
  /** ISO time until which Lumi is paused, or null. */
  snooze_until: string | null;
  ask_timeout_s: number;
  remind_consent: boolean;
  calendar_ics_urls: string[];
  show_companion: boolean;
  launch_at_login: boolean;
  /** v3: per calendar event choice, key -> join | skip (written by PUT /api/companion/calendar/events/{key}). */
  event_choices?: Record<string, "join" | "skip">;
}

export type DetectionDecision = "ask" | "join" | "quiet" | "ignore" | "never";
export type DetectionSource = "desktop" | "extension" | "calendar";

/**
 * A meeting Lumi noticed (POST /api/companion/detections, WS `meeting_detected` / `detection_updated`).
 * `status`, `meeting_id`, `source` and `created_at` are optional extras: the contract only guarantees the
 * first seven keys, so the UI never depends on them being present.
 */
export interface Detection {
  id: string;
  app: CompanionApp | string;
  title: string;
  url: string;
  decision: DetectionDecision;
  reason: string;
  expires_at: string;
  source?: DetectionSource;
  created_at?: string;
  started_at?: string | null;
  status?: "pending" | "joined" | "declined" | "snoozed" | "expired";
  meeting_id?: string | null;
}

export type DetectionAction = "join" | "decline" | "always_app" | "never_app" | "snooze";
export interface DetectionResponse {
  action: DetectionAction;
  mode?: JoinMode;
  snooze_minutes?: number;
}
export interface DetectionResult {
  detection: Detection;
  meeting?: Meeting;
  stream_url?: string;
}

// ------------------------------------------------------------------ v2: first-run setup

export type SetupComponentId = "llm" | "embedding" | "whisper" | "voice" | "vad" | "runtime";
export type SetupComponentStatus = "missing" | "queued" | "downloading" | "verifying" | "ready" | "error";
export type SetupProfile = "standard" | "light";

export interface SetupComponent {
  id: SetupComponentId | string;
  name: string;
  description: string;
  size_bytes: number;
  status: SetupComponentStatus;
  downloaded_bytes: number;
  error?: string;
}

export interface SetupStatus {
  ready: boolean;
  profile: SetupProfile;
  disk_free_bytes: number;
  components: SetupComponent[];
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
  | { type: "notes"; meeting_id: string; data: { notes: string; locked?: boolean } }
  | { type: "action_items"; meeting_id: string; data: { items: WorkItem[] } }
  | { type: "artifact"; meeting_id: string; data: { artifact: Artifact } }
  | { type: "tool_approval"; meeting_id: string; data: ToolApproval }
  | { type: "tool_approval_resolved"; meeting_id: string; data: { id: string; decision: ToolGrant } }
  | { type: "summary"; meeting_id: string; data: Summary }
  | { type: "activity"; meeting_id: string; data: Activity }
  | { type: "speaking"; meeting_id: string; data: SpeakingData }
  | { type: "error"; meeting_id: string; data: { message: string } }
  | { type: "model_pull"; meeting_id: string; data: ModelPull }
  | { type: "meeting_detected"; meeting_id: string; data: Detection }
  | { type: "detection_updated"; meeting_id: string; data: Detection }
  | { type: "setup_progress"; meeting_id: string; data: SetupComponent }
  | { type: "setup_done"; meeting_id: string; data: { ready: boolean } }
  // v4
  | { type: "account"; meeting_id: string; data: { account: Account | null } | Account | null }
  | { type: "fallback_local"; meeting_id: string; data: { meeting_id?: string; reason?: string } }
  | { type: "platform_changed"; meeting_id: string; data: { platform?: string; missing?: string[] } }
  | { type: "muted_by_host"; meeting_id: string; data: Record<string, unknown> | null }
  | { type: "rejoining"; meeting_id: string; data: { attempt?: number } }
  | { type: "stopped_listening"; meeting_id: string; data: { by?: string } }
  | { type: "screen_description"; meeting_id: string; data: ScreenDescription }
  | { type: "ping"; meeting_id: string; data: unknown };

export type LiveEventType = LiveEvent["type"];

// ------------------------------------------------------------------ sharing (docs/integrations/sharing.md)

export type ShareProviderId =
  | "slack" | "discord" | "notion" | "confluence" | "linear" | "jira" | "github" | "todoist" | "asana" | "trello" | "clickup"
  | "hubspot" | "salesforce" | "webhook";
/** message: a chat channel; page: a new page; tasks: one task per action item; crm: logged on a CRM record; webhook: JSON to another app */
export type ShareKind = "message" | "page" | "tasks" | "crm" | "webhook";
export type ShareTarget = "markdown" | "google_docs" | ShareProviderId;
export type SharePart = "summary" | "decisions" | "action_items" | "questions" | "notes" | "docs" | "transcript";

export interface ShareField {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  placeholder: string;
  hint: string;
}

/** A place notes can go, as Settings > Sharing shows it. Saved keys are never sent back, only whether they are set. */
export interface ShareConnection {
  id: ShareProviderId;
  label: string;
  kind: ShareKind;
  help_url: string;
  fields: ShareField[];
  connected: boolean;
  values: Record<string, string>;
  secrets_set: Record<string, boolean>;
  destination: string;
  connected_at: string | null;
}

export interface ShareTask {
  id: string;
  title: string;
  owner: string;
  due: string;
}

export interface SharePreview {
  target: ShareTarget;
  label: string;
  kind: "copy" | ShareKind;
  destination: string;
  connected: boolean;
  include: Record<SharePart, boolean>;
  markdown: string;
  html?: string;
  /** webhook only: the JSON that is sent (plus the time it is sent) */
  payload?: Record<string, unknown>;
  tasks: ShareTask[];
  all_items: ShareTask[];
  warnings: string[];
  empty: boolean;
  preview_id: string;
}

export interface ShareEntry {
  at: string;
  target: ShareTarget;
  label: string;
  destination: string;
  url: string | null;
  count: number | null;
}

export interface ShareResult {
  url: string | null;
  message: string;
  links?: { title: string; url: string; id: string }[];
  entry: ShareEntry;
}

export interface ShareRequest {
  target: ShareTarget;
  include?: Partial<Record<SharePart, boolean>>;
  item_ids?: string[];
  preview_id?: string;
}

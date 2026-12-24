// Shapes shared with the Rust side (src-tauri/src/companion/mod.rs, settings.rs, lib.rs).

export type JoinPolicy = "ask" | "auto" | "calendar" | "quiet" | "never";
export type AppPolicy = "inherit" | "ask" | "auto" | "quiet" | "never";
/** v3: "auto" (default) joins as a participant when the link allows it, otherwise listens on this computer. */
export type JoinMode = "auto" | "listen_local" | "participant_bot";
export type AppKey = "google_meet" | "teams" | "zoom" | "webex" | "slack" | "other";
export type Mode = "idle" | "prompt" | "toast" | "panel";
export type MascotState = "idle" | "asking" | "listening" | "thinking" | "speaking" | "paused" | "error";

export interface CompanionSettings {
  join_policy: JoinPolicy;
  join_mode: JoinMode;
  apps: Record<AppKey, AppPolicy>;
  snooze_until: string | null;
  ask_timeout_s: number;
  remind_consent: boolean;
  calendar_ics_urls: string[];
  show_companion: boolean;
  launch_at_login: boolean;
}

export interface Detection {
  id: string;
  app: string;
  title: string | null;
  url: string | null;
  decision: "ask" | "join" | "quiet" | "ignore" | string;
  reason: string | null;
  expires_at: string | null;
  status?: string | null;
  /** v3: the meeting is on the user's calendar */
  on_calendar?: boolean | null;
  /** v3: the calendar invite has attendees outside the user's team */
  has_guests?: boolean | null;
}

/** v3: a web search waiting for the user's OK (WS `tool_approval`). */
export interface ToolApproval {
  id: string;
  meeting_id: string;
  tool: string;
  question: string;
  query: string;
  asker?: string | null;
  channel?: string | null;
  expires_at?: string | null;
  /** epoch ms (app clock) when the bubble stops waiting */
  deadline_ms: number;
  shown_at_ms: number;
}

export type ApprovalDecision = "once" | "meeting" | "always" | "deny";

export interface Prompt {
  detection: Detection;
  app_label: string;
  deadline_ms: number;
  timeout_s: number;
  shown_at_ms: number;
}

export interface Toast {
  kind: "joined" | "quiet" | "left" | "ended" | "error" | "info" | "warning" | "stopped" | "update" | string;
  text: string;
  until_ms: number;
  /** v4: a button on the toast */
  action?: ToastAction | null;
}

/** v4: "Rejoin" after Lumi stopped listening or left, the macOS permission, "Restart" for an update. */
export type ToastAction = "rejoin" | "screen_permission" | "restart_update";

/** v4: what Lumi asks the owner before doing (contract v4, tool approvals have kinds). */
export type ToolKind = "web_search" | "create_doc" | "create_board" | "share_recap";

export interface ActiveMeeting {
  meeting_id: string;
  detection_id: string | null;
  app: string;
  app_label: string;
  title: string;
  started_ms: number;
  mode: JoinMode;
  quiet: boolean;
  recording: boolean;
  connected: boolean;
  warning: string | null;
  /** v4: the meeting link (for "Rejoin") */
  url?: string | null;
  /** v4: one line about the call right now ("Getting back into the call…", "The host muted Lumi") */
  note?: string | null;
}

export interface SetupSummary {
  known: boolean;
  ready: boolean;
  active: boolean;
  percent: number | null;
  profile: string | null;
}

export interface Source {
  index: number;
  title?: string;
  url?: string;
  domain?: string;
}

export interface Answer {
  id: number | string;
  question?: string;
  answer: string;
  sources?: Source[];
  status?: string;
  asked_by?: string;
}

export interface Snapshot {
  status: "starting" | "offline" | "meeting" | "asking" | "setup" | "paused" | "ready";
  status_text: string;
  mascot: MascotState;
  mode: Mode;
  side: "left" | "right";
  prompt: Prompt | null;
  /** the web search waiting for an OK, shown after any join prompt */
  approval?: ToolApproval | null;
  approvals_waiting?: number;
  toast: Toast | null;
  meeting: ActiveMeeting | null;
  answers: Answer[];
  setup: SetupSummary;
  paused_until: string | null;
  paused_indefinitely: boolean;
  companion: CompanionSettings;
  voice_muted: boolean;
  backend_up: boolean;
  onboarding_done: boolean;
  now_ms: number;
  /** v4: offer "Rejoin" for this meeting */
  rejoin?: ActiveMeeting | null;
  /** v4 (macOS): system audio needs the "Screen & System Audio Recording" permission */
  needs_screen_permission?: boolean;
  /** v4: a downloaded update waits for a restart (its version) */
  update_ready?: string | null;
}

export interface SetupComponent {
  id: "llm" | "embedding" | "whisper" | "voice" | "vad" | "runtime" | string;
  name: string;
  description: string;
  size_bytes: number;
  status: "missing" | "queued" | "downloading" | "verifying" | "ready" | "error";
  downloaded_bytes: number;
  error?: string | null;
}

export interface SetupStatus {
  ready: boolean;
  profile: "standard" | "light";
  disk_free_bytes: number;
  components: SetupComponent[];
}

export interface SystemInfo {
  os: string;
  arch: string;
  total_memory_bytes: number;
  recommended_profile: "standard" | "light";
  version: string;
}

/** v4: "Use a team server" (Settings > Advanced). */
export interface TeamServer {
  url: string;
  token: string;
}

/** v4: Settings > About > updates. */
export interface UpdateInfo {
  current_version: string;
  enabled: boolean;
  reason: string | null;
  ready_version: string | null;
  auto_update: boolean;
}

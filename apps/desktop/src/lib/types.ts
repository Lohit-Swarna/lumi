// Shapes shared with the Rust side (src-tauri/src/companion/mod.rs, settings.rs, lib.rs).

export type JoinPolicy = "ask" | "auto" | "calendar" | "quiet" | "never";
export type AppPolicy = "inherit" | "ask" | "auto" | "quiet" | "never";
export type JoinMode = "listen_local" | "participant_bot";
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
}

export interface Prompt {
  detection: Detection;
  app_label: string;
  deadline_ms: number;
  timeout_s: number;
  shown_at_ms: number;
}

export interface Toast {
  kind: "joined" | "quiet" | "left" | "ended" | "error" | "info" | string;
  text: string;
  until_ms: number;
}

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

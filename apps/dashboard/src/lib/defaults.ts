import { deepMerge } from "./settings";
import type { CompanionSettings, Settings } from "./types";

/** Contract defaults for settings.companion (docs/architecture/interfaces.md, "v2: Lumi desktop companion"; v3 makes join_mode "auto"). */
export const DEFAULT_COMPANION: CompanionSettings = {
  join_policy: "ask",
  join_mode: "auto",
  apps: { google_meet: "inherit", teams: "inherit", zoom: "inherit", webex: "inherit", slack: "inherit", other: "inherit" },
  snooze_until: null,
  ask_timeout_s: 45,
  remind_consent: true,
  calendar_ics_urls: [],
  show_companion: true,
  launch_at_login: true,
};

/** Defaults from the contract; shown read-only when the server has no /api/settings yet. */
export const DEFAULT_SETTINGS: Settings = {
  assistant: { bot_name: "Lumi", response_policy: "suggest", voice_replies: false, chat_replies: true },
  models: { llm_model: "qwen3:4b", embedding_model: "nomic-embed-text", whisper_model: "small", whisper_device: "auto", tts_backend: "piper", piper_voice: "en_US-ljspeech-medium" },
  audio: { vad_engine: "silero", vad_threshold_db: -42, vad_silence_ms: 700 },
  language: { spoken_language: "", translate_to: "", post_translations: false, summary_language: "" },
  privacy: { retention_days: 0, require_consent: true, crash_reports: "not_asked" },
  search: { results: 6, pages_to_read: 3, cache_ttl_s: 3600, safe_search: 1 },
  companion: DEFAULT_COMPANION,
  tools: { web_search: "ask", approval_timeout_s: 90 },
  guests: { mode: "notes_only", team_domains: [], team_names: [] },
  bot: { admission_timeout_s: 600, max_duration_h: 8, alone_timeout_s: 120, headless: true },
  memory: { cross_meeting: true },
};

/**
 * Fill in anything an older server leaves out (for example `companion` before v2), so the form always has
 * every field. Only leaves the user changes end up in the PUT body, because the diff is taken against this.
 */
export function withDefaults(s: Partial<Settings> | undefined): Settings {
  return deepMerge(structuredClone(DEFAULT_SETTINGS), (s ?? {}) as Partial<Settings>);
}

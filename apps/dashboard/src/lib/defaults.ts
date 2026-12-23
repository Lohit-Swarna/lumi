import type { Settings } from "./types";

/** Defaults from the contract; shown read-only when the server has no /api/settings yet. */
export const DEFAULT_SETTINGS: Settings = {
  assistant: { bot_name: "Nova", response_policy: "suggest", voice_replies: true, chat_replies: true },
  models: { llm_model: "qwen3:4b", embedding_model: "nomic-embed-text", whisper_model: "small", whisper_device: "auto", tts_backend: "piper", piper_voice: "en_US-ljspeech-medium" },
  audio: { vad_engine: "silero", vad_threshold_db: -42, vad_silence_ms: 700 },
  language: { spoken_language: "", translate_to: "", post_translations: false, summary_language: "" },
  privacy: { retention_days: 0, require_consent: true },
  search: { results: 6, pages_to_read: 3, cache_ttl_s: 3600, safe_search: 1 },
};

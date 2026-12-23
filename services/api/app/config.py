"""Runtime configuration, read from environment variables (prefix ``MA_``)."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MA_", env_file=".env", extra="ignore")

    # --- general -------------------------------------------------------
    app_name: str = "MeetMind AI"
    data_dir: Path = Path("./data")
    database_url: str = ""  # defaults to sqlite in data_dir
    api_token: str = ""  # when set, every API call needs "Authorization: Bearer <token>"
    admin_password: str = ""  # enables POST /api/auth/login (signed 7-day session tokens)
    secret_key: str = ""  # HMAC key for session tokens; generated and kept in data_dir when empty
    session_ttl_s: int = 7 * 24 * 3600
    login_max_attempts: int = 5  # failed logins per client per login_window_s
    login_window_s: int = 300
    cors_origins: list[str] = Field(default_factory=lambda: [
        "http://localhost:8000", "http://127.0.0.1:8000", "http://localhost:5173", "http://127.0.0.1:5173",
        "http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:4173", "http://127.0.0.1:4173",  # website live demo
        "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"])
    cors_origin_regex: str = r"chrome-extension://[a-p]{32}"
    log_format: str = "text"  # "text" or "json"
    log_level: str = "INFO"
    redis_url: str = ""  # e.g. redis://localhost:6379/0 for a shared search cache
    retention_check_s: int = 3600
    max_concurrent_bots: int = 4
    public_base_url: str = "http://localhost:8000"

    # --- LLM (Ollama) --------------------------------------------------
    llm_backend: str = "ollama"  # "ollama" or "fake" (tests / demos without a model)
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "qwen3:4b"
    ollama_timeout: float = 120.0
    llm_temperature: float = 0.3
    llm_context_chars: int = 12000
    embedding_backend: str = ""  # "ollama", "fake" or "none"; empty = follow llm_backend
    embedding_model: str = "nomic-embed-text"
    memory_chunk_chars: int = 400
    memory_chunk_overlap: int = 100
    memory_top_k: int = 3

    # --- search (SearXNG) ----------------------------------------------
    searxng_url: str = "http://localhost:8080"
    search_results: int = 6
    pages_to_read: int = 3
    page_max_chars: int = 6000
    fetch_timeout: float = 10.0
    user_agent: str = "MeetMindAI/1.0 (+self-hosted meeting assistant)"
    safe_search: int = 1
    search_cache_ttl_s: int = 3600
    search_cache_size: int = 256
    render_js: bool = False  # render pages with Chromium when the static HTML has too little text
    render_min_chars: int = 400

    # --- speech-to-text (faster-whisper) --------------------------------
    stt_backend: str = "faster-whisper"  # "faster-whisper" or "fake"
    whisper_model: str = "small"  # tiny | base | small | medium | large-v3 | distil-large-v3 or a local path
    whisper_device: str = "auto"  # cpu | cuda | auto
    whisper_compute_type: str = "int8"
    whisper_language: str = ""  # empty = auto-detect
    whisper_beam_size: int = 1

    # --- voice activity detection ---------------------------------------
    vad_engine: str = ""  # "silero" or "energy"; empty = silero when faster-whisper is installed
    vad_speech_prob: float = 0.5  # silero speech probability threshold
    vad_threshold_db: float = -42.0
    vad_min_speech_ms: int = 300
    vad_silence_ms: int = 700
    vad_max_segment_s: float = 20.0

    # --- text-to-speech (Piper) ------------------------------------------
    tts_backend: str = "piper"  # "piper", "espeak" or "fake"
    piper_binary: str = "piper"
    piper_voice: str = "/models/piper/en_US-ljspeech-medium.onnx"
    piper_speaker: int | None = None
    espeak_voice: str = "en-us"
    piper_voices_dir: str = ""  # where Piper voices (*.onnx) live; default: the folder of piper_voice

    # --- meeting bots -----------------------------------------------------
    default_bot_name: str = "Nova"
    browser_headless: bool = True
    browser_executable: str = ""  # use a system Chromium instead of Playwright's bundled one
    browser_profile_dir: Path = Path("./data/browser-profiles")
    join_timeout_s: int = 300  # how long to wait for the host to admit the bot
    leave_when_alone_s: int = 120
    max_meeting_minutes: int = 240
    max_extension_sessions: int = 20
    extension_idle_timeout_s: float = 600.0  # end an extension session after this long without messages
    extension_max_frame_bytes: int = 1_000_000

    # --- assistant behaviour ----------------------------------------------
    wake_words: list[str] = Field(default_factory=lambda: ["hey {name}", "ok {name}", "{name}"])
    followup_window_s: float = 8.0
    max_spoken_chars: int = 450
    summary_refresh_segments: int = 40
    response_policy: str = "auto"  # auto | suggest | silent (default for new meetings)
    duplicate_window_s: float = 30.0  # don't answer the same question twice within this window
    min_question_chars: int = 6
    retention_days: int = 0  # 0 = keep meetings forever
    require_consent: bool = True

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return normalize_database_url(self.database_url)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{(self.data_dir / 'assistant.db').resolve()}"


def normalize_database_url(url: str) -> str:
    """Plain ``postgresql://`` URLs use the pure-Python, BSD-licensed pg8000 driver."""
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+pg8000://" + url[len(prefix):]
    return url


def default_vad_engine() -> str:
    try:
        import faster_whisper  # noqa: F401
        import onnxruntime  # noqa: F401
        return "silero"
    except Exception:  # noqa: BLE001
        return "energy"


@lru_cache
def get_settings() -> Settings:
    return Settings()

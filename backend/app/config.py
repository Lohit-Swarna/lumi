"""Runtime configuration, read from environment variables (prefix ``MA_``)."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MA_", env_file=".env", extra="ignore")

    # --- general -------------------------------------------------------
    app_name: str = "OpenMeet Assistant"
    data_dir: Path = Path("./data")
    database_url: str = ""  # defaults to sqlite in data_dir
    api_token: str = ""  # when set, every API call needs "Authorization: Bearer <token>"
    cors_origins: list[str] = Field(default_factory=lambda: ["*"])
    max_concurrent_bots: int = 4
    public_base_url: str = "http://localhost:8000"

    # --- LLM (Ollama) --------------------------------------------------
    llm_backend: str = "ollama"  # "ollama" or "fake" (tests / demos without a model)
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "qwen3:4b"
    ollama_timeout: float = 120.0
    llm_temperature: float = 0.3
    llm_context_chars: int = 12000

    # --- search (SearXNG) ----------------------------------------------
    searxng_url: str = "http://localhost:8080"
    search_results: int = 6
    pages_to_read: int = 3
    page_max_chars: int = 6000
    fetch_timeout: float = 10.0
    user_agent: str = "OpenMeetAssistant/1.0 (+self-hosted meeting assistant)"

    # --- speech-to-text (faster-whisper) --------------------------------
    stt_backend: str = "faster-whisper"  # "faster-whisper" or "fake"
    whisper_model: str = "small"  # tiny | base | small | medium | large-v3 | distil-large-v3 or a local path
    whisper_device: str = "auto"  # cpu | cuda | auto
    whisper_compute_type: str = "int8"
    whisper_language: str = ""  # empty = auto-detect
    whisper_beam_size: int = 1

    # --- voice activity detection ---------------------------------------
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

    # --- meeting bots -----------------------------------------------------
    default_bot_name: str = "Nova"
    browser_headless: bool = True
    browser_executable: str = ""  # use a system Chromium instead of Playwright's bundled one
    browser_profile_dir: Path = Path("./data/browser-profiles")
    join_timeout_s: int = 300  # how long to wait for the host to admit the bot
    leave_when_alone_s: int = 120
    max_meeting_minutes: int = 240

    # --- assistant behaviour ----------------------------------------------
    wake_words: list[str] = Field(default_factory=lambda: ["hey {name}", "ok {name}", "{name}"])
    followup_window_s: float = 8.0
    max_spoken_chars: int = 450
    summary_refresh_segments: int = 40

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{(self.data_dir / 'assistant.db').resolve()}"


@lru_cache
def get_settings() -> Settings:
    return Settings()

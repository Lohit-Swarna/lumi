"""Runtime configuration, read from environment variables (prefix ``MA_``).

``MA_DESKTOP=1`` (set by the Lumi desktop app, which runs this backend as a sidecar) switches the
defaults to a self-contained install: SQLite and models in the user's data folder, the bundled
llama.cpp runtime instead of Ollama, the built-in web search instead of SearXNG, Silero VAD and no
Redis. Every default can still be overridden with its own variable.
"""
from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MA_", env_file=".env", extra="ignore")

    # --- general -------------------------------------------------------
    app_name: str = "Lumi"
    desktop: bool = False  # MA_DESKTOP=1: running as the desktop app's sidecar (see the module docstring)
    data_dir: Path = Path("./data")
    database_url: str = ""  # defaults to sqlite in data_dir
    api_token: str = ""  # when set, every API call needs "Authorization: Bearer <token>"
    # MA_EXTENSION_TOKEN: a second token accepted only on the endpoints the browser extension uses
    # (see security.EXTENSION_SCOPE); the desktop app hands it to the extension through native messaging.
    extension_token: str = ""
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

    # --- LLM ------------------------------------------------------------
    # "llamacpp" (bundled llama-server, desktop default), "ollama" (server default), "openai" (any
    # OpenAI-compatible server at openai_base_url) or "fake" (tests / demos without a model)
    llm_backend: str = ""
    ollama_url: str = "http://localhost:11434"
    # v4: a vision-language model (describes a shared screen); "light" machines get qwen3-vl:2b-instruct
    # (runtime_settings picks it from the RAM size while this is left at the default)
    ollama_model: str = "qwen3-vl:4b-instruct"
    ollama_timeout: float = 120.0
    llm_temperature: float = 0.3
    llm_context_chars: int = 12000
    embedding_backend: str = ""  # "ollama", "llamacpp", "openai", "fake" or "none"; empty = follow llm_backend
    embedding_model: str = "nomic-embed-text"
    memory_chunk_chars: int = 400
    memory_chunk_overlap: int = 100
    memory_top_k: int = 3

    # --- local runtime (llama.cpp's llama-server, MIT) -----------------------------
    llama_server_binary: str = ""  # path to llama-server; empty = "llama-server" on PATH
    llama_lib_dir: str = ""  # folder with llama.cpp's shared libraries when they are not next to the binary
    llama_model_path: str = ""  # a GGUF chat model; empty = the downloaded model of the setup profile
    llama_embedding_model_path: str = ""  # a GGUF embedding model; empty = the downloaded one
    llama_ctx_size: int = 8192
    llama_threads: int = 0  # 0 = llama-server's default
    llama_gpu_layers: int = -1  # -1 = llama-server's default (all layers on Metal/Vulkan/CUDA builds)
    llama_extra_args: str = ""  # extra command-line arguments for the chat server (shell-style)
    llama_start_timeout_s: float = 180.0
    llama_max_restarts: int = 5  # consecutive crashes before giving up (reset after a healthy minute)
    openai_base_url: str = ""  # llm_backend=openai: e.g. http://127.0.0.1:8080/v1
    openai_api_key: str = ""
    openai_model: str = ""

    # --- first-run setup (model downloads) -------------------------------------------
    model_mirror: str = ""  # replaces https://huggingface.co in the model manifest (corporate mirrors)
    model_profile: str = ""  # "standard" or "light"; empty = remembered choice, else chosen from the RAM size
    download_concurrency: int = 2

    # --- search ----------------------------------------------------------
    search_backend: str = ""  # "builtin" (DuckDuckGo + Wikipedia, desktop default), "searxng" or "none"
    searxng_url: str = "http://localhost:8080"
    search_results: int = 6
    pages_to_read: int = 3
    page_max_chars: int = 6000
    fetch_timeout: float = 10.0
    user_agent: str = "Lumi/1.0 (+open-source meeting companion)"
    search_min_interval_s: float = 1.0  # built-in search: at most one request per source per interval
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
    tts_backend: str = "piper"  # "piper", "espeak" or "fake" (piper falls back to espeak when it is missing)
    piper_binary: str = "piper"  # MA_PIPER_BINARY: the desktop app points this at its bundled sidecar
    piper_voice: str = ""  # a voice .onnx; empty = the downloaded voice, else /models/piper/en_US-ljspeech-medium.onnx
    piper_speaker: int | None = None
    espeak_voice: str = "en-us"
    piper_voices_dir: str = ""  # where Piper voices (*.onnx) live; default: the folder of piper_voice

    # --- meeting bots -----------------------------------------------------
    default_bot_name: str = "Lumi"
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
    # Where "Report on GitHub" opens a prefilled issue (owner/repo). Crash reports are never sent by Lumi itself.
    support_repo: str = "Lohit-Swarna/lumi"

    # --- desktop companion -----------------------------------------------------------
    calendar_refresh_s: int = 600  # how often the configured calendar (ICS) links are fetched
    calendar_check_s: int = 60  # how often upcoming calendar meetings are checked
    calendar_lead_s: int = 180  # a meeting is reported this long before it starts (and while it runs)
    detection_dedupe_s: int = 600  # the same meeting reported again within this window is one detection

    # --- phone reading (off until the user turns it on; see docs/architecture/phone.md) -----------
    phone_host: str = "0.0.0.0"  # the phone listener's address; the main API always stays on 127.0.0.1
    phone_port: int = 8766  # first choice of port; another free one is picked and kept if it is taken
    phone_pair_ttl_s: float = 300.0  # how long a pairing QR code works (it works once)
    phone_allow_server: bool = False  # MA_PHONE_ALLOW_SERVER=1: offer phone reading outside the desktop app

    @model_validator(mode="after")
    def _desktop_defaults(self) -> "Settings":
        given = self.model_fields_set
        if self.desktop:
            if "data_dir" not in given:
                self.data_dir = default_desktop_data_dir()
            if "browser_profile_dir" not in given:
                self.browser_profile_dir = self.data_dir / "browser-profiles"
        if not self.llm_backend:
            self.llm_backend = "llamacpp" if self.desktop else "ollama"
        if not self.search_backend:
            self.search_backend = "builtin" if self.desktop else "searxng"
        if not self.piper_voice:
            local = self.data_dir / "models" / "voice" / "en_US-ljspeech-medium.onnx"
            self.piper_voice = str(local) if (self.desktop or local.exists()) else "/models/piper/en_US-ljspeech-medium.onnx"
        if self.desktop and "vad_engine" not in given:
            self.vad_engine = "silero"
        return self

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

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


def default_desktop_data_dir() -> Path:
    """The per-user data folder of the desktop app (used when MA_DATA_DIR is not set)."""
    home = Path.home()
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA") or home / "AppData" / "Local")
        return base / "Lumi"
    if sys.platform == "darwin":
        return home / "Library" / "Application Support" / "Lumi"
    return Path(os.environ.get("XDG_DATA_HOME") or home / ".local" / "share") / "lumi"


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

"""Runtime-editable settings (``GET/PUT /api/settings``).

Defaults come from the environment (:class:`app.config.Settings`); changes made through the API
are validated with Pydantic, deep-merged into the current values and persisted in the ``settings``
table (one row per section), so they survive restarts.
"""
from __future__ import annotations

import copy
import re
import threading
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .config import Settings, default_vad_engine

_LANG = r"^[A-Za-z]{0,3}(-[A-Za-z0-9]{1,8})?$"


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AssistantSettings(_Section):
    bot_name: str = Field("Lumi", min_length=1, max_length=60)
    response_policy: Literal["auto", "suggest", "silent"] = "auto"
    voice_replies: bool = False  # answers in writing by default; spoken answers are opt-in
    chat_replies: bool = True

    @field_validator("bot_name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("bot_name must not be blank")
        return v


class ModelSettings(_Section):
    llm_model: str = Field("qwen3-vl:4b-instruct", min_length=1, max_length=200, pattern=r"^[\w.:/@+-]+$")
    embedding_model: str = Field("nomic-embed-text", min_length=1, max_length=200, pattern=r"^[\w.:/@+-]+$")
    whisper_model: str = Field("small", min_length=1, max_length=300, pattern=r"^[\w./:-]+$")
    whisper_device: Literal["auto", "cpu", "cuda"] = "auto"
    tts_backend: Literal["piper", "espeak", "fake"] = "piper"
    piper_voice: str = Field("en_US-ljspeech-medium", min_length=1, max_length=200, pattern=r"^[\w.-]+$")


class AudioSettings(_Section):
    vad_engine: Literal["silero", "energy"] = "silero"
    vad_threshold_db: float = Field(-42.0, ge=-90, le=0)
    vad_silence_ms: int = Field(700, ge=100, le=5000)


class LanguageSettings(_Section):
    spoken_language: str = Field("", max_length=12, pattern=_LANG)
    translate_to: str = Field("", max_length=12, pattern=_LANG)
    post_translations: bool = False
    summary_language: str = Field("", max_length=12, pattern=_LANG)


class PrivacySettings(_Section):
    retention_days: int = Field(0, ge=0, le=36500)
    require_consent: bool = True
    # Crash reports (app/support/crash.py): "not_asked" until the person answers the one-time question after
    # the first crash; "on" offers each report (nothing is ever sent without them seeing it); "off" keeps none.
    crash_reports: Literal["not_asked", "on", "off"] = "not_asked"


class SearchSettings(_Section):
    results: int = Field(6, ge=1, le=20)
    pages_to_read: int = Field(3, ge=0, le=10)
    cache_ttl_s: int = Field(3600, ge=0, le=7 * 24 * 3600)
    safe_search: int = Field(1, ge=0, le=2)


class ToolSettings(_Section):
    """Tools Lumi asks permission for (interfaces.md v3, "Tool approvals"). Web search is Lumi's tool.

    v4: with a signed-in owner, actions a guest asks for (web search, a doc, a whiteboard, posting a recap)
    ask the owner first; ``allow`` (set by an "always" answer) lets guests do that action without asking."""

    web_search: Literal["ask", "allow", "never"] = "ask"
    approval_timeout_s: int = Field(90, ge=10, le=600)
    create_doc: Literal["ask", "allow"] = "ask"
    create_board: Literal["ask", "allow"] = "ask"
    share_recap: Literal["ask", "allow"] = "ask"


class MemorySettings(_Section):
    """v4 cross-meeting memory: notes, decisions and open action items of earlier meetings with the same
    people are added to Lumi's context ("Earlier meetings with these people")."""

    cross_meeting: bool = True


class BotSettings(_Section):
    """v4 meeting bot (Lumi as its own participant): lobby wait, longest stay, leave when alone, browser window."""

    admission_timeout_s: int = Field(600, ge=10, le=7200)
    max_duration_h: float = Field(8, gt=0, le=24)
    alone_timeout_s: int = Field(120, ge=5, le=3600)
    headless: bool = True


_DOMAIN = re.compile(r"^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


class GuestSettings(_Section):
    """Outside guests (interfaces.md v3, "Guests"). With no team list nobody counts as a guest."""

    mode: Literal["notes_only", "allow", "stay_out"] = "notes_only"
    team_domains: list[str] = Field(default_factory=list, max_length=50)
    team_names: list[str] = Field(default_factory=list, max_length=500)

    @field_validator("team_domains")
    @classmethod
    def _domains(cls, domains: list[str]) -> list[str]:
        out: list[str] = []
        for d in domains:
            d = d.strip().lower().lstrip("@")
            if not d:
                continue
            if not _DOMAIN.match(d):
                raise ValueError(f"not an email domain: {d[:60]!r}")
            if d not in out:
                out.append(d)
        return out

    @field_validator("team_names")
    @classmethod
    def _names(cls, names: list[str]) -> list[str]:
        out: list[str] = []
        for n in names:
            n = " ".join(str(n).split())
            if len(n) > 120:
                raise ValueError("team names must be at most 120 characters")
            if n and n.lower() not in {x.lower() for x in out}:
                out.append(n)
        return out


JoinPolicy = Literal["ask", "auto", "calendar", "quiet", "never"]
AppPolicy = Literal["inherit", "ask", "auto", "quiet", "never"]
COMPANION_APPS = ("google_meet", "teams", "zoom", "webex", "slack", "other")
EVENT_KEY = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_EVENT_CHOICES = 300


class CompanionApps(_Section):
    google_meet: AppPolicy = "inherit"
    teams: AppPolicy = "inherit"
    zoom: AppPolicy = "inherit"
    webex: AppPolicy = "inherit"
    slack: AppPolicy = "inherit"
    other: AppPolicy = "inherit"


class CompanionSettings(_Section):
    """When the desktop companion may join a meeting it notices (interfaces.md, "Join permission levels")."""

    join_policy: JoinPolicy = "ask"
    # auto: the visible participant for Google Meet / Teams links, listening on this computer otherwise
    join_mode: Literal["auto", "listen_local", "participant_bot"] = "auto"
    apps: CompanionApps = Field(default_factory=CompanionApps)
    snooze_until: str | None = None  # ISO 8601; nothing is joined before this time
    ask_timeout_s: int = Field(45, ge=5, le=600)
    remind_consent: bool = True
    calendar_ics_urls: list[str] = Field(default_factory=list, max_length=10)
    show_companion: bool = True
    launch_at_login: bool = True
    # per calendar event (key from GET /api/companion/calendar) -> join | skip; pruned after the event ends
    event_choices: dict[str, Literal["join", "skip"]] = Field(default_factory=dict)

    @field_validator("event_choices")
    @classmethod
    def _choices(cls, v: dict[str, str]) -> dict[str, str]:
        if len(v) > MAX_EVENT_CHOICES:
            raise ValueError(f"at most {MAX_EVENT_CHOICES} event choices")
        for key in v:
            if not EVENT_KEY.match(key):
                raise ValueError(f"not a calendar event key: {key[:60]!r}")
        return v

    @field_validator("snooze_until")
    @classmethod
    def _iso(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        try:
            dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
        except ValueError as e:
            raise ValueError("snooze_until must be an ISO 8601 date-time") from e
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat()

    @field_validator("calendar_ics_urls")
    @classmethod
    def _urls(cls, urls: list[str]) -> list[str]:
        out: list[str] = []
        for u in urls:
            u = u.strip()
            if len(u) > 2000:
                raise ValueError("calendar link too long")
            if u.lower().startswith("webcal://"):
                u = "https://" + u[9:]
            p = urlparse(u)
            if p.scheme not in ("http", "https") or not p.hostname:
                raise ValueError("calendar links must be http(s) or webcal links")
            if u not in out:
                out.append(u)
        return out

    def app_policy(self, app: str) -> str:
        return getattr(self.apps, app if app in COMPANION_APPS else "other")

    def snoozed(self, now: datetime | None = None) -> bool:
        if not self.snooze_until:
            return False
        now = now or datetime.now(timezone.utc)
        return now < datetime.fromisoformat(self.snooze_until)


class RuntimeSettings(_Section):
    assistant: AssistantSettings = Field(default_factory=AssistantSettings)
    models: ModelSettings = Field(default_factory=ModelSettings)
    audio: AudioSettings = Field(default_factory=AudioSettings)
    language: LanguageSettings = Field(default_factory=LanguageSettings)
    privacy: PrivacySettings = Field(default_factory=PrivacySettings)
    search: SearchSettings = Field(default_factory=SearchSettings)
    companion: CompanionSettings = Field(default_factory=CompanionSettings)
    tools: ToolSettings = Field(default_factory=ToolSettings)
    guests: GuestSettings = Field(default_factory=GuestSettings)
    memory: MemorySettings = Field(default_factory=MemorySettings)
    bot: BotSettings = Field(default_factory=BotSettings)


SECTIONS = tuple(RuntimeSettings.model_fields)


def _voice_name(path: str) -> str:
    name = path.rsplit("/", 1)[-1]
    return name[:-5] if name.endswith(".onnx") else name


DEFAULT_OLLAMA_MODEL = "qwen3-vl:4b-instruct"
LIGHT_OLLAMA_MODEL = "qwen3-vl:2b-instruct"


def default_ollama_model(configured: str) -> str:
    """The configured Ollama model; the default one is swapped for the 2B model on machines with less than
    12 GB of memory (the same rule as the desktop's "light" profile). The bare ``qwen3-vl:4b`` tag is the
    thinking variant in the Ollama library, so the defaults name the instruct tags."""
    if configured != DEFAULT_OLLAMA_MODEL:
        return configured
    from .setup.manager import GiB, total_ram_bytes
    ram = total_ram_bytes()
    return LIGHT_OLLAMA_MODEL if ram is not None and ram < 12 * GiB else configured


def defaults_from_env(cfg: Settings) -> dict[str, Any]:
    vad = cfg.vad_engine or default_vad_engine()
    return {
        "assistant": {"bot_name": cfg.default_bot_name, "response_policy": cfg.response_policy,
                      "voice_replies": False, "chat_replies": True},
        "models": {"llm_model": default_ollama_model(cfg.ollama_model), "embedding_model": cfg.embedding_model,
                   "whisper_model": cfg.whisper_model, "whisper_device": cfg.whisper_device,
                   "tts_backend": cfg.tts_backend, "piper_voice": _voice_name(cfg.piper_voice)},
        "audio": {"vad_engine": vad if vad in ("silero", "energy") else "energy", "vad_threshold_db": cfg.vad_threshold_db,
                  "vad_silence_ms": cfg.vad_silence_ms},
        "language": {"spoken_language": cfg.whisper_language, "translate_to": "", "post_translations": False,
                     "summary_language": ""},
        "privacy": {"retention_days": cfg.retention_days, "require_consent": cfg.require_consent},
        "search": {"results": cfg.search_results, "pages_to_read": cfg.pages_to_read,
                   "cache_ttl_s": cfg.search_cache_ttl_s, "safe_search": cfg.safe_search},
        "companion": CompanionSettings().model_dump(),
        "tools": ToolSettings().model_dump(),
        "guests": GuestSettings().model_dump(),
        "memory": MemorySettings().model_dump(),
        "bot": {**BotSettings().model_dump(), "alone_timeout_s": max(5, min(3600, int(cfg.leave_when_alone_s))),
                "headless": cfg.browser_headless},
    }


def deep_merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


class RuntimeSettingsStore:
    """Thread-safe cache of the current runtime settings, backed by the database."""

    def __init__(self, db, env: Settings):  # noqa: ANN001
        self.db = db
        self.env = env
        self._lock = threading.Lock()
        self._listeners: list = []
        self._current = self._load()

    def _load(self) -> RuntimeSettings:
        stored = {k: v for k, v in self.db.get_settings().items() if k in SECTIONS and isinstance(v, dict)}
        merged = deep_merge(defaults_from_env(self.env), stored)
        try:
            return RuntimeSettings.model_validate(merged)
        except Exception:  # noqa: BLE001 - a stale stored value must not stop the server
            clean: dict[str, Any] = defaults_from_env(self.env)
            for key, section in stored.items():
                try:
                    candidate = deep_merge(clean, {key: section})
                    RuntimeSettings.model_validate(candidate)
                    clean = candidate
                except Exception:  # noqa: BLE001
                    continue
            return RuntimeSettings.model_validate(clean)

    def current(self) -> RuntimeSettings:
        return self._current

    def as_dict(self) -> dict[str, Any]:
        return self._current.model_dump()

    def on_change(self, fn) -> None:  # noqa: ANN001
        self._listeners.append(fn)

    def update(self, patch: dict[str, Any]) -> RuntimeSettings:
        """Deep-merge ``patch`` into the current settings. Raises pydantic.ValidationError."""
        unknown = set(patch) - set(SECTIONS)
        if unknown:
            raise ValueError(f"unknown settings section(s): {', '.join(sorted(unknown))}")
        with self._lock:
            old = self._current
            merged = deep_merge(old.model_dump(), patch)
            new = RuntimeSettings.model_validate(merged)
            changed = {k: getattr(new, k).model_dump(mode="json") for k in patch}
            self.db.put_settings(changed)
            self._current = new
        for fn in self._listeners:
            fn(old, new)
        return new

    def replace(self, section: str, key: str, value: Any) -> RuntimeSettings:
        """Set one field to ``value`` without deep-merging (so keys of a dict field can be removed)."""
        if section not in SECTIONS:
            raise ValueError(f"unknown settings section: {section}")
        with self._lock:
            old = self._current
            data = old.model_dump()
            data[section][key] = copy.deepcopy(value)
            new = RuntimeSettings.model_validate(data)
            self.db.put_settings({section: getattr(new, section).model_dump(mode="json")})
            self._current = new
        for fn in self._listeners:
            fn(old, new)
        return new

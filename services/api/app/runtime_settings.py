"""Runtime-editable settings (``GET/PUT /api/settings``).

Defaults come from the environment (:class:`app.config.Settings`); changes made through the API
are validated with Pydantic, deep-merged into the current values and persisted in the ``settings``
table (one row per section), so they survive restarts.
"""
from __future__ import annotations

import copy
import threading
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .config import Settings, default_vad_engine

_LANG = r"^[A-Za-z]{0,3}(-[A-Za-z0-9]{1,8})?$"


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AssistantSettings(_Section):
    bot_name: str = Field("Nova", min_length=1, max_length=60)
    response_policy: Literal["auto", "suggest", "silent"] = "auto"
    voice_replies: bool = True
    chat_replies: bool = True

    @field_validator("bot_name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("bot_name must not be blank")
        return v


class ModelSettings(_Section):
    llm_model: str = Field("qwen3:4b", min_length=1, max_length=200, pattern=r"^[\w.:/@+-]+$")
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


class SearchSettings(_Section):
    results: int = Field(6, ge=1, le=20)
    pages_to_read: int = Field(3, ge=0, le=10)
    cache_ttl_s: int = Field(3600, ge=0, le=7 * 24 * 3600)
    safe_search: int = Field(1, ge=0, le=2)


class RuntimeSettings(_Section):
    assistant: AssistantSettings = Field(default_factory=AssistantSettings)
    models: ModelSettings = Field(default_factory=ModelSettings)
    audio: AudioSettings = Field(default_factory=AudioSettings)
    language: LanguageSettings = Field(default_factory=LanguageSettings)
    privacy: PrivacySettings = Field(default_factory=PrivacySettings)
    search: SearchSettings = Field(default_factory=SearchSettings)


SECTIONS = tuple(RuntimeSettings.model_fields)


def _voice_name(path: str) -> str:
    name = path.rsplit("/", 1)[-1]
    return name[:-5] if name.endswith(".onnx") else name


def defaults_from_env(cfg: Settings) -> dict[str, Any]:
    vad = cfg.vad_engine or default_vad_engine()
    return {
        "assistant": {"bot_name": cfg.default_bot_name, "response_policy": cfg.response_policy,
                      "voice_replies": True, "chat_replies": True},
        "models": {"llm_model": cfg.ollama_model, "embedding_model": cfg.embedding_model,
                   "whisper_model": cfg.whisper_model, "whisper_device": cfg.whisper_device,
                   "tts_backend": cfg.tts_backend, "piper_voice": _voice_name(cfg.piper_voice)},
        "audio": {"vad_engine": vad if vad in ("silero", "energy") else "energy", "vad_threshold_db": cfg.vad_threshold_db,
                  "vad_silence_ms": cfg.vad_silence_ms},
        "language": {"spoken_language": cfg.whisper_language, "translate_to": "", "post_translations": False,
                     "summary_language": ""},
        "privacy": {"retention_days": cfg.retention_days, "require_consent": cfg.require_consent},
        "search": {"results": cfg.search_results, "pages_to_read": cfg.pages_to_read,
                   "cache_ttl_s": cfg.search_cache_ttl_s, "safe_search": cfg.safe_search},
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
            changed = {k: getattr(new, k).model_dump() for k in patch}
            self.db.put_settings(changed)
            self._current = new
        for fn in self._listeners:
            fn(old, new)
        return new

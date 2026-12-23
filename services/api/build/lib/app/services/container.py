"""Shared services (models, clients, database), built once per process."""
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..agent.semantic import Embedder, OllamaEmbedder, VectorStore, build_embedder, build_store
from ..config import Settings
from ..db import Database
from ..llm import LLM, build_llm
from ..llm.ollama import OllamaLLM
from ..llm.ollama_admin import OllamaAdmin
from ..runtime_settings import RuntimeSettings, RuntimeSettingsStore
from ..search.cache import SearchCache, build_cache
from ..search.pipeline import ResearchPipeline
from ..search.reader import PageReader, PageRenderer
from ..search.searxng import SearxngClient
from ..security import AuthManager
from ..speech.stt import STT, FasterWhisperSTT, build_stt
from ..speech.tts import TTS, EspeakTTS, FakeTTS, PiperTTS
from .events import EventBus

log = logging.getLogger(__name__)


def voices_dir(settings: Settings) -> Path:
    return Path(settings.piper_voices_dir) if settings.piper_voices_dir else Path(settings.piper_voice).parent


def piper_voice_path(settings: Settings, voice: str) -> str:
    """A runtime voice name ("en_US-ljspeech-medium") -> the .onnx file in the voices directory."""
    if voice.endswith(".onnx") and Path(voice).is_absolute():
        return voice
    return str(voices_dir(settings) / f"{voice}.onnx")


@dataclass
class Services:
    settings: Settings
    db: Database
    bus: EventBus
    llm: LLM
    search: SearxngClient | None
    reader: PageReader | None
    stt: STT
    tts: TTS
    stt_slots: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(2))
    llm_slots: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(2))
    runtime: RuntimeSettingsStore = None  # type: ignore[assignment]
    cache: SearchCache | None = None
    pipeline: ResearchPipeline | None = None
    embedder: Embedder | None = None
    vector_store: VectorStore | None = None
    ollama: OllamaAdmin | None = None
    auth: AuthManager = None  # type: ignore[assignment]
    model_pulls: dict[str, dict[str, Any]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.runtime is None:
            self.runtime = RuntimeSettingsStore(self.db, self.settings)
        if self.cache is None:
            self.cache = build_cache(self.settings.redis_url, self.settings.search_cache_size)
        if self.pipeline is None and self.search is not None:
            self.pipeline = ResearchPipeline(self.search, self.reader, self.cache)
        if self.embedder is None:
            self.embedder = build_embedder(self.settings, self.runtime.current().models.embedding_model)
        if self.vector_store is None:
            self.vector_store = build_store(self.db)
        if self.ollama is None:
            self.ollama = OllamaAdmin(self.settings.ollama_url)
        if self.auth is None:
            self.auth = AuthManager(self.settings)
        self.runtime.on_change(self.apply_runtime)
        self.apply_runtime(None, self.runtime.current())

    def search_options(self) -> dict[str, Any]:
        s = self.runtime.current().search
        return {"results": s.results, "pages_to_read": s.pages_to_read, "cache_ttl_s": s.cache_ttl_s,
                "safe_search": s.safe_search}

    def apply_runtime(self, old: RuntimeSettings | None, new: RuntimeSettings) -> None:
        """Push runtime settings into the long-lived clients (used by new requests and sessions)."""
        m = new.models
        if isinstance(self.llm, OllamaLLM) and self.llm.model != m.llm_model:
            log.info("LLM model -> %s", m.llm_model)
            self.llm.model = m.llm_model
        if isinstance(self.embedder, OllamaEmbedder) and self.embedder.model != m.embedding_model:
            self.embedder.model = m.embedding_model
        if isinstance(self.stt, FasterWhisperSTT) and (self.stt.model_name != m.whisper_model
                                                       or self.stt.device != m.whisper_device):
            log.info("speech model -> %s (%s)", m.whisper_model, m.whisper_device)
            self.stt = FasterWhisperSTT(m.whisper_model, m.whisper_device, self.settings.whisper_compute_type,
                                        self.settings.whisper_beam_size,
                                        download_root=str(self.settings.data_dir / "whisper"))
        self.tts = self._tts_for(m.tts_backend, m.piper_voice)

    def _tts_for(self, backend: str, voice: str) -> TTS:
        cur = self.tts
        if backend == "piper":
            path = piper_voice_path(self.settings, voice)
            if isinstance(cur, PiperTTS) and cur.voice == path:
                return cur
            if isinstance(cur, PiperTTS) and Path(cur.voice).stem == voice:
                return cur
            return PiperTTS(self.settings.piper_binary, path, self.settings.piper_speaker)
        if backend == "espeak":
            return cur if isinstance(cur, EspeakTTS) else EspeakTTS(self.settings.espeak_voice)
        if backend == "fake":
            return cur if isinstance(cur, FakeTTS) else FakeTTS()
        return cur

    async def aclose(self) -> None:
        for c in (self.llm, self.search, self.reader, self.embedder, self.ollama, self.cache):
            if c is not None:
                try:
                    await c.aclose()
                except Exception:  # noqa: BLE001
                    pass


def build_services(settings: Settings) -> Services:
    renderer = None
    if settings.render_js:
        renderer = PageRenderer(executable_path=settings.browser_executable, user_agent=settings.user_agent,
                                timeout_s=max(settings.fetch_timeout, 10.0))
    return Services(
        settings=settings,
        db=Database(settings.resolved_database_url),
        bus=EventBus(),
        llm=build_llm(settings),
        search=SearxngClient(settings.searxng_url, timeout=settings.fetch_timeout) if settings.searxng_url else None,
        reader=PageReader(timeout=settings.fetch_timeout, user_agent=settings.user_agent, max_chars=settings.page_max_chars,
                          renderer=renderer, render_min_chars=settings.render_min_chars),
        stt=build_stt(settings),
        tts=_initial_tts(settings),
    )


def _initial_tts(settings: Settings) -> TTS:
    from ..speech.tts import build_tts
    return build_tts(settings)

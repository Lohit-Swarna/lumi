"""Shared services (models, clients, database), built once per process."""
from __future__ import annotations

import asyncio
import logging
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..agent.semantic import Embedder, OllamaEmbedder, VectorStore, build_embedder, build_store
from ..config import Settings
from ..db import Database
from ..llm import LLM, build_llm
from ..llm.llamacpp import LlamaCppRuntime, find_llama_server
from ..llm.ollama import OllamaLLM
from ..llm.ollama_admin import OllamaAdmin
from ..runtime_settings import RuntimeSettings, RuntimeSettingsStore
from ..search.builtin import BuiltinSearchClient
from ..search.cache import SearchCache, build_cache
from ..search.pipeline import ResearchPipeline
from ..search.reader import PageReader, PageRenderer
from ..search.searxng import SearxngClient
from ..security import AuthManager
from ..setup import SetupManager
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
    setup: SetupManager | None = None
    local_runtime: LlamaCppRuntime | None = None  # the bundled llama-server (llm_backend=llamacpp)
    artifacts: Any = None  # ArtifactService: meeting docs and whiteboards
    account: Any = None  # AccountService (app.account): the signed-in owner, owner() -> (name, email) | None
    _background: set = field(default_factory=set)

    def __post_init__(self) -> None:
        if self.runtime is None:
            self.runtime = RuntimeSettingsStore(self.db, self.settings)
        if self.setup is None:
            self.setup = SetupManager(self.settings, self.bus,
                                      runtime_binary=lambda: find_llama_server(self.settings.llama_server_binary),
                                      required=self.required_components)
        self.setup.on_done(self._after_setup)
        if self.cache is None:
            self.cache = build_cache(self.settings.redis_url, self.settings.search_cache_size)
        if self.pipeline is None and self.search is not None:
            self.pipeline = ResearchPipeline(self.search, self.reader, self.cache)
        if self.embedder is None:
            self.embedder = build_embedder(self.settings, self.runtime.current().models.embedding_model,
                                           runtime=self.local_runtime)
        if self.vector_store is None:
            self.vector_store = build_store(self.db)
        if self.ollama is None:
            self.ollama = OllamaAdmin(self.settings.ollama_url)
        if self.auth is None:
            self.auth = AuthManager(self.settings)
        if self.artifacts is None:
            from .artifacts import ArtifactService
            self.artifacts = ArtifactService(self)
        if self.account is None:
            from ..account import AccountService
            self.account = AccountService(self.db, self.bus)
        self.runtime.on_change(self.apply_runtime)
        self.apply_runtime(None, self.runtime.current())

    def required_components(self) -> list[str]:
        """Setup components the current configuration needs before it is "ready"."""
        cfg = self.settings
        rt = self.runtime.current() if self.runtime is not None else None
        out: list[str] = []
        if cfg.llm_backend == "llamacpp":
            out += ["llm", "runtime"]
        if (cfg.embedding_backend or cfg.llm_backend) == "llamacpp":
            out.append("embedding")
        if isinstance(self.stt, FasterWhisperSTT):
            out.append("whisper")
        if (rt.models.tts_backend if rt else cfg.tts_backend) == "piper" and cfg.desktop:
            out.append("voice")
        if (rt.audio.vad_engine if rt else cfg.vad_engine) == "silero":
            out.append("vad")
        return out

    def chat_model_path(self) -> Path | None:
        if self.settings.llama_model_path:
            return Path(self.settings.llama_model_path).expanduser()
        return self.setup.llm_path() if self.setup else None

    def chat_mmproj_path(self) -> Path | None:
        """The vision projector for the chat model (``MA_LLAMA_MMPROJ_PATH``, else the downloaded one that
        belongs to the same model variant). With an explicit ``MA_LLAMA_MODEL_PATH`` only the explicit
        projector is used, so a projector never gets paired with a model it wasn't made for."""
        explicit = getattr(self.settings, "llama_mmproj_path", "") or os.environ.get("MA_LLAMA_MMPROJ_PATH", "")
        if explicit:
            return Path(explicit).expanduser()
        if self.settings.llama_model_path:
            return None
        return self.setup.mmproj_path() if self.setup else None

    def embedding_model_path(self) -> Path | None:
        if self.settings.llama_embedding_model_path:
            return Path(self.settings.llama_embedding_model_path).expanduser()
        return self.setup.embedding_path() if self.setup else None

    def whisper_source(self, name: str) -> str:
        """A whisper model name -> the downloaded model folder when there is one (else the name)."""
        local = self.setup.whisper_dir(name) if self.setup else None
        return str(local) if local is not None else name

    def _whisper_local_only(self, source: str) -> bool:
        """Desktop app: a model of the setup manifest that is not downloaded yet is never fetched by
        faster-whisper itself (the setup downloads it, resumable and verified)."""
        if not self.settings.desktop or self.setup is None:
            return False
        return source in self.setup.manifest["components"]["whisper"].get("variants", {})

    async def _after_setup(self) -> None:
        """New files were downloaded: point speech recognition and the voice at them."""
        self.apply_runtime(None, self.runtime.current())
        if self.local_runtime is not None:
            task = asyncio.create_task(self.local_runtime.warm_up(), name="llama-warm-up")
            self._background.add(task)
            task.add_done_callback(self._background.discard)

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
        whisper = self.whisper_source(m.whisper_model)
        if isinstance(self.stt, FasterWhisperSTT) and (self.stt.model_name != whisper
                                                       or self.stt.device != m.whisper_device):
            log.info("speech model -> %s (%s)", m.whisper_model, m.whisper_device)
            self.stt = FasterWhisperSTT(whisper, m.whisper_device, self.settings.whisper_compute_type,
                                        self.settings.whisper_beam_size,
                                        download_root=str(self.settings.data_dir / "whisper"),
                                        local_files_only=self._whisper_local_only(whisper))
        self.tts = self._tts_for(m.tts_backend, m.piper_voice)

    def _tts_for(self, backend: str, voice: str) -> TTS:
        cur = self.tts
        if backend == "piper":
            path = piper_voice_path(self.settings, voice)
            if isinstance(cur, PiperTTS) and cur.voice == path:
                return cur
            if isinstance(cur, PiperTTS) and Path(cur.voice).stem == voice:
                return cur
            return PiperTTS(self.settings.piper_binary, path, self.settings.piper_speaker,
                            fallback=EspeakTTS(self.settings.espeak_voice))
        if backend == "espeak":
            return cur if isinstance(cur, EspeakTTS) else EspeakTTS(self.settings.espeak_voice)
        if backend == "fake":
            return cur if isinstance(cur, FakeTTS) else FakeTTS()
        return cur

    async def aclose(self) -> None:
        if self.setup is not None:
            await self.setup.cancel()
        if self.artifacts is not None:
            await self.artifacts.aclose()
        for c in (self.llm, self.search, self.reader, self.embedder, self.ollama, self.cache, self.local_runtime):
            if c is not None:
                try:
                    await c.aclose()
                except Exception:  # noqa: BLE001
                    pass


def build_search(settings: Settings):  # noqa: ANN201
    if settings.search_backend == "builtin":
        return BuiltinSearchClient(user_agent=settings.user_agent, timeout=settings.fetch_timeout,
                                   min_interval_s=settings.search_min_interval_s)
    if settings.search_backend == "searxng" and settings.searxng_url:
        return SearxngClient(settings.searxng_url, timeout=settings.fetch_timeout)
    return None


def build_services(settings: Settings) -> Services:
    renderer = None
    if settings.render_js:
        renderer = PageRenderer(executable_path=settings.browser_executable, user_agent=settings.user_agent,
                                timeout_s=max(settings.fetch_timeout, 10.0))
    db = Database(settings.resolved_database_url)
    bus = EventBus()
    setup = SetupManager(settings, bus, runtime_binary=lambda: find_llama_server(settings.llama_server_binary))
    holder: dict[str, Services] = {}
    local_runtime = None
    if settings.llm_backend == "llamacpp" or settings.embedding_backend == "llamacpp":
        local_runtime = LlamaCppRuntime(settings, chat_model=lambda: holder["svc"].chat_model_path(),
                                        embedding_model=lambda: holder["svc"].embedding_model_path(),
                                        chat_mmproj=lambda: holder["svc"].chat_mmproj_path())
    stt = build_stt(settings)
    if isinstance(stt, FasterWhisperSTT):  # use the downloaded model folder when there is one
        local = setup.whisper_dir(settings.whisper_model)
        if local is not None:
            stt.model_name = str(local)
        elif settings.desktop and settings.whisper_model in setup.manifest["components"]["whisper"]["variants"]:
            stt.local_files_only = True
    svc = Services(
        settings=settings,
        db=db,
        bus=bus,
        llm=build_llm(settings, runtime=local_runtime),
        search=build_search(settings),
        reader=PageReader(timeout=settings.fetch_timeout, user_agent=settings.user_agent, max_chars=settings.page_max_chars,
                          renderer=renderer, render_min_chars=settings.render_min_chars),
        stt=stt,
        tts=_initial_tts(settings),
        setup=setup,
        local_runtime=local_runtime,
    )
    holder["svc"] = svc
    setup.required_fn = svc.required_components
    return svc


def _initial_tts(settings: Settings) -> TTS:
    from ..speech.tts import build_tts
    return build_tts(settings)

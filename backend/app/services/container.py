"""Shared services (models, clients, database), built once per process."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field

from ..config import Settings
from ..db import Database
from ..llm import LLM, build_llm
from ..search.reader import PageReader
from ..search.searxng import SearxngClient
from ..speech.stt import STT, build_stt
from ..speech.tts import TTS, build_tts
from .events import EventBus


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

    async def aclose(self) -> None:
        for c in (self.llm, self.search, self.reader):
            if c is not None:
                try:
                    await c.aclose()
                except Exception:  # noqa: BLE001
                    pass


def build_services(settings: Settings) -> Services:
    return Services(
        settings=settings,
        db=Database(settings.resolved_database_url),
        bus=EventBus(),
        llm=build_llm(settings),
        search=SearxngClient(settings.searxng_url, timeout=settings.fetch_timeout) if settings.searxng_url else None,
        reader=PageReader(timeout=settings.fetch_timeout, user_agent=settings.user_agent, max_chars=settings.page_max_chars),
        stt=build_stt(settings),
        tts=build_tts(settings),
    )

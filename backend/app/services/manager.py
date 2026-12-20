"""Starts, tracks and stops meeting sessions."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

from ..agent.agent import MeetingAgent
from ..agent.memory import MeetingMemory
from ..meetings import detect_platform, normalize_meet_url
from .container import Services
from .session import ACTIVE, BotFactory, MeetingSession

log = logging.getLogger(__name__)


class CapacityError(RuntimeError):
    pass


class SessionManager:
    def __init__(self, services: Services, bot_factory: BotFactory | None = None):
        self.s = services
        self.bot_factory = bot_factory
        self.sessions: dict[str, MeetingSession] = {}
        self.tasks: dict[str, asyncio.Task] = {}

    def recover(self) -> None:
        """Meetings that were live when the server stopped can't be resumed; mark them."""
        for m in self.s.db.list_meetings(limit=1000):
            if m.status in ACTIVE:
                self.s.db.update_meeting(m.id, status="failed", status_detail="The server restarted during the meeting",
                                         ended_at=datetime.now(timezone.utc))

    def active_count(self) -> int:
        return sum(1 for t in self.tasks.values() if not t.done())

    async def start(self, *, url: str, platform: str = "", bot_name: str = "", language: str = "", translate_to: str = "",
                    voice_replies: bool = True, chat_replies: bool = True, post_translations: bool = False,
                    title: str = "") -> dict[str, Any]:
        if self.active_count() >= self.s.settings.max_concurrent_bots:
            raise CapacityError(f"Already running {self.active_count()} bots (limit {self.s.settings.max_concurrent_bots})")
        url = normalize_meet_url(url)
        platform = platform or detect_platform(url)
        if platform == "unknown":
            raise ValueError("Unrecognised meeting link. Paste a Google Meet or Microsoft Teams link.")
        m = self.s.db.create_meeting(url=url, platform=platform, bot_name=bot_name or self.s.settings.default_bot_name,
                                     language=language, translate_to=translate_to, voice_replies=voice_replies,
                                     chat_replies=chat_replies, post_translations=post_translations,
                                     title=title or _default_title(platform))
        session = MeetingSession(m.id, self.s, self.bot_factory)
        self.sessions[m.id] = session
        task = asyncio.create_task(self._run(session), name=f"meeting-{m.id}")
        self.tasks[m.id] = task
        self.s.bus.publish(m.id, "status", m.to_dict())
        return m.to_dict()

    async def _run(self, session: MeetingSession) -> None:
        try:
            await session.run()
        except asyncio.CancelledError:
            self.s.db.update_meeting(session.id, status="ended", status_detail="Stopped",
                                     ended_at=datetime.now(timezone.utc))
            raise
        except Exception as e:  # noqa: BLE001
            log.exception("meeting %s crashed", session.id)
            m = self.s.db.update_meeting(session.id, status="failed", status_detail=f"Internal error: {e}",
                                         ended_at=datetime.now(timezone.utc))
            if m:
                self.s.bus.publish(session.id, "status", m.to_dict())
        finally:
            self.sessions.pop(session.id, None)

    async def stop(self, meeting_id: str) -> bool:
        session = self.sessions.get(meeting_id)
        if session is None:
            return False
        await session.stop()
        return True

    async def wait(self, meeting_id: str, timeout: float | None = None) -> None:
        task = self.tasks.get(meeting_id)
        if task:
            await asyncio.wait_for(asyncio.shield(task), timeout)

    async def ask(self, meeting_id: str, question: str, broadcast: bool = False) -> dict[str, Any]:
        session = self.sessions.get(meeting_id)
        if session is not None:
            ans = await session.ask_from_dashboard(question, broadcast)
            return {"answer": ans.text, "sources": ans.sources, "used_search": ans.used_search, "latency_ms": ans.latency_ms}
        # meeting is over: answer from its stored transcript
        m = self.s.db.get_meeting(meeting_id)
        if m is None:
            raise KeyError(meeting_id)
        memory = MeetingMemory(self.s.settings.llm_context_chars)
        for seg in self.s.db.segments(meeting_id):
            memory.add(seg.speaker, seg.text, seg.source)
        memory.notes = m.running_summary
        agent = MeetingAgent(self.s.llm, self.s.search, self.s.reader, name=m.bot_name, memory=memory,
                             search_results=self.s.settings.search_results, pages_to_read=self.s.settings.pages_to_read)
        async with self.s.llm_slots:
            ans = await agent.answer(question, asker="Dashboard")
        it = self.s.db.add_interaction(meeting_id, channel="dashboard", asked_by="Dashboard", question=question,
                                       answer=ans.text, sources=ans.sources, used_search=ans.used_search,
                                       latency_ms=ans.latency_ms)
        self.s.bus.publish(meeting_id, "interaction", it.to_dict())
        return {"answer": ans.text, "sources": ans.sources, "used_search": ans.used_search, "latency_ms": ans.latency_ms}

    async def shutdown(self) -> None:
        for s in list(self.sessions.values()):
            await s.stop()
        tasks = [t for t in self.tasks.values() if not t.done()]
        if tasks:
            done, pending = await asyncio.wait(tasks, timeout=30)
            for t in pending:
                t.cancel()


def _default_title(platform: str) -> str:
    label = {"google_meet": "Google Meet", "teams": "Teams meeting", "mock_meet": "Test meeting",
             "mock_teams": "Test Teams meeting"}.get(platform, "Meeting")
    return f"{label} · {datetime.now().strftime('%b %d, %H:%M')}"

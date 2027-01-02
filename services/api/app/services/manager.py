"""Starts, tracks and stops meeting sessions (bot mode and extension mode)."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

from ..agent.activity import ActivityLog
from ..agent.agent import MeetingAgent
from ..agent.memory import MeetingMemory
from ..agent.semantic import SemanticMemory
from ..meetings import detect_platform, normalize_meet_url
from .container import Services
from .session import ACTIVE, BotFactory, MeetingSession

log = logging.getLogger(__name__)

EXTENSION_PLATFORMS = {"google_meet", "teams", "mock_meet", "mock_teams"}
LOCAL_PLATFORMS = {"google_meet", "teams", "zoom", "webex", "slack", "other", "mock_meet", "mock_teams", "mock_zoom"}
STREAM_MODES = ("extension", "local")  # sessions fed through the extension stream protocol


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

    def active_count(self, mode: str = "bot") -> int:
        modes = STREAM_MODES if mode in STREAM_MODES else (mode,)
        return sum(1 for mid, t in self.tasks.items()
                   if not t.done() and (s := self.sessions.get(mid)) is not None and s.mode in modes)

    def live_count(self) -> int:
        return sum(1 for t in self.tasks.values() if not t.done())

    async def start(self, *, url: str, platform: str = "", bot_name: str = "", language: str | None = None,
                    translate_to: str | None = None, voice_replies: bool | None = None, chat_replies: bool | None = None,
                    post_translations: bool | None = None, title: str = "", response_policy: str | None = None,
                    mode: str = "bot", guests: list[str] | None = None) -> dict[str, Any]:
        rt = self.s.runtime.current()
        if mode == "bot" and self.active_count("bot") >= self.s.settings.max_concurrent_bots:
            raise CapacityError(f"Already running {self.active_count('bot')} bots (limit {self.s.settings.max_concurrent_bots})")
        if mode in STREAM_MODES and self.active_count(mode) >= self.s.settings.max_extension_sessions:
            raise CapacityError(f"Already running {self.active_count(mode)} listening sessions "
                                f"(limit {self.s.settings.max_extension_sessions})")
        if mode == "local":  # the desktop app listens on this computer: any app, the link is optional
            url = normalize_meet_url(url) if url else ""
            detected = detect_platform(url) if url else "unknown"
            platform = detected if detected != "unknown" else (platform if platform in LOCAL_PLATFORMS else "other")
        else:
            url = normalize_meet_url(url)
            platform = platform or detect_platform(url)
            if platform == "unknown" or (mode == "extension" and platform not in EXTENSION_PLATFORMS):
                raise ValueError("Unrecognised meeting link. Paste a Google Meet, Microsoft Teams or Zoom link."
                             if mode != "extension" else
                             "Unrecognised meeting link. Paste a Google Meet or Microsoft Teams link.")
        now = datetime.now(timezone.utc)
        fields: dict[str, Any] = dict(
            url=url, platform=platform, mode=mode, bot_name=bot_name or rt.assistant.bot_name,
            language=rt.language.spoken_language if language is None else language,
            translate_to=rt.language.translate_to if translate_to is None else translate_to,
            voice_replies=rt.assistant.voice_replies if voice_replies is None else voice_replies,
            chat_replies=rt.assistant.chat_replies if chat_replies is None else chat_replies,
            post_translations=rt.language.post_translations if post_translations is None else post_translations,
            response_policy=response_policy or rt.assistant.response_policy,
            title=title or _default_title(platform, mode), participants=[], action_items=[], tool_grants={},
            guests=list(guests or [])[:100], guest_mode=rt.guests.mode, notes_locked=False)
        if mode == "extension":  # the user is already in the call
            fields.update(status="in_meeting", status_detail="Listening through the browser extension", started_at=now)
        elif mode == "local":
            fields.update(status="in_meeting", status_detail="Listening on this computer", started_at=now)
        m = self.s.db.create_meeting(**fields)
        session = MeetingSession(m.id, self.s, self.bot_factory)
        self.sessions[m.id] = session
        task = asyncio.create_task(self._run(session), name=f"meeting-{m.id}")
        self.tasks[m.id] = task
        self.s.bus.publish(m.id, "status", m.to_dict())
        return m.to_dict()

    async def start_extension(self, **kw: Any) -> dict[str, Any]:
        return await self.start(mode="extension", **kw)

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

    def _offline_agent(self, meeting_id: str) -> MeetingAgent:
        """An agent for a finished meeting, primed from its stored transcript and memory."""
        m = self.s.db.get_meeting(meeting_id)
        if m is None:
            raise KeyError(meeting_id)
        memory = MeetingMemory(self.s.settings.llm_context_chars)
        for seg in self.s.db.segments(meeting_id):
            memory.add(seg.speaker, seg.text, seg.source)
        memory.notes = m.running_summary
        activity = ActivityLog(self.s.db, self.s.bus, meeting_id)
        semantic = None
        if self.s.embedder is not None and self.s.vector_store is not None:
            semantic = SemanticMemory(meeting_id, self.s.embedder, self.s.vector_store, activity=activity)
        rt = self.s.runtime.current()

        def record(query: str, cached: bool, latency_ms: int, sources: list[dict[str, Any]]) -> None:
            self.s.db.add_search(meeting_id=meeting_id, query=query[:2000], cached=cached, latency_ms=latency_ms,
                                 results=sources)
        return MeetingAgent(self.s.llm, self.s.search, self.s.reader, name=m.bot_name, memory=memory,
                            search_results=rt.search.results, pages_to_read=rt.search.pages_to_read,
                            context_chars=self.s.settings.llm_context_chars, activity=activity,
                            pipeline=self.s.pipeline, semantic=semantic, record_search=record,
                            search_options=self.s.search_options)

    async def ask(self, meeting_id: str, question: str, broadcast: bool = False) -> dict[str, Any]:
        session = self.sessions.get(meeting_id)
        if session is not None:
            ans = await session.ask_from_dashboard(question, broadcast)
            if ans is None:  # pragma: no cover - dashboard questions are not de-duplicated
                return {"answer": "", "sources": [], "used_search": False, "latency_ms": 0}
            return _answer_dict(ans)
        # meeting is over: answer from its stored transcript
        agent = self._offline_agent(meeting_id)
        if question.lstrip().startswith("/"):
            done = await self._offline_command(meeting_id, question, agent)
            if done is not None:
                return done
        async with self.s.llm_slots:
            ans = await agent.answer(question, asker="Dashboard")
        it = self.s.db.add_interaction(meeting_id, channel="dashboard", asked_by="Dashboard", question=question,
                                       answer=ans.text, sources=ans.sources, used_search=ans.used_search,
                                       grounded=ans.grounded, latency_ms=ans.latency_ms, status="answered")
        self.s.bus.publish(meeting_id, "interaction", it.to_dict())
        ans.interaction_id, ans.status = it.id, it.status
        return _answer_dict(ans)

    async def _offline_command(self, meeting_id: str, question: str, agent: MeetingAgent) -> dict[str, Any] | None:
        """Slash commands typed in the Ask box of a finished meeting. None: not a command, answer it normally."""
        from ..agent import commands as slash
        found = slash.resolve(question)
        if found is None:
            return None
        cmd, arg = found
        m = self.s.db.get_meeting(meeting_id)
        assert m is not None
        text = ""
        used_search = False
        sources: list[dict[str, Any]] = []
        if cmd.name == "help" or (cmd.name in ("ask", "web") and not arg):
            text = slash.help_text(m.bot_name, in_call=False)
        elif cmd.name == "summary":
            s = m.summary or {}
            text = slash.notes_reply(str(s.get("overview") or "") or m.running_summary or "")
        elif cmd.name == "actions":
            text = slash.actions_reply(list(m.action_items or []))
        elif cmd.name == "search":
            text = slash.search_reply(slash.find_in_transcript(self.s.db.segments(meeting_id), arg), arg) if arg \
                else "Type /search and the words to find."
        elif cmd.name == "translate":
            target, body = slash.split_translate(arg)
            if not target:
                text = "Type /translate and a language, for example /translate hi."
            else:
                if not body:  # the last few minutes of the meeting
                    body = slash.recent_text(agent.memory.lines, now=agent.memory.lines[-1].at if agent.memory.lines
                                             else None)
                if not body:
                    text = "Nothing was said in this meeting to translate."
                else:
                    from ..agent.prompts import language_name
                    async with self.s.llm_slots:
                        text = f"({language_name(target)}) {await agent.translate(body, target)}"
        elif cmd.name in ("ask", "web"):
            async with self.s.llm_slots:
                ans = await agent.answer(arg, asker="Dashboard", force_search=cmd.name == "web")
            text, sources, used_search = ans.text, ans.sources, ans.used_search
        elif cmd.name in ("stop", "screen"):
            text = "This meeting has ended."
        else:
            return None  # /recap, /doc, /board: the app handles these itself
        it = self.s.db.add_interaction(meeting_id, channel="dashboard", asked_by="Dashboard", question=question[:500],
                                       answer=text, sources=sources, used_search=used_search, status="answered")
        self.s.bus.publish(meeting_id, "interaction", it.to_dict())
        return {"answer": text, "sources": sources, "used_search": used_search, "latency_ms": 0, "grounded": False,
                "interaction_id": it.id, "status": it.status}

    def dismiss(self, meeting_id: str, interaction_id: int) -> dict[str, Any]:
        it = self.s.db.get_interaction(interaction_id)
        if it is None or it.meeting_id != meeting_id:
            raise KeyError(interaction_id)
        if it.status != "suggested":
            raise ValueError(f"Interaction is {it.status}, not a pending suggestion")
        it = self.s.db.update_interaction(interaction_id, status="dismissed")
        assert it is not None
        self.s.bus.publish(meeting_id, "interaction", it.to_dict())
        ActivityLog(self.s.db, self.s.bus, meeting_id).record("coordinator", "dismiss", f"interaction {interaction_id}")
        return it.to_dict()

    async def shutdown(self) -> None:
        for s in list(self.sessions.values()):
            await s.stop()
        tasks = [t for t in self.tasks.values() if not t.done()]
        if tasks:
            done, pending = await asyncio.wait(tasks, timeout=30)
            for t in pending:
                t.cancel()


def _answer_dict(ans: Any) -> dict[str, Any]:
    return {"answer": ans.text, "sources": ans.sources, "used_search": ans.used_search, "latency_ms": ans.latency_ms,
            "grounded": ans.grounded, "interaction_id": ans.interaction_id, "status": ans.status}


def _default_title(platform: str, mode: str = "bot") -> str:
    label = {"google_meet": "Google Meet", "teams": "Teams meeting", "mock_meet": "Test meeting",
             "mock_teams": "Test Teams meeting", "mock_zoom": "Test Zoom meeting", "zoom": "Zoom meeting", "webex": "Webex meeting",
             "slack": "Slack huddle"}.get(platform, "Meeting")
    return f"{label} · {datetime.now().strftime('%b %d, %H:%M')}"

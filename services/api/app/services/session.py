"""One live meeting: bot (or browser extension) + audio pipeline + specialist agents + persistence.

Response policies (``meeting.response_policy``):

* ``auto``: answers are posted in the meeting chat and/or spoken right away.
* ``suggest``: answers are stored with status ``suggested`` and published as ``suggestion`` events;
  nothing reaches the meeting until someone approves (``approve()``), or dismisses it.
* ``silent``: transcribe only. Nothing is ever posted or spoken into the meeting; questions asked
  from the dashboard or the extension are still answered privately.

Outside guests (``meeting.guests``) with guest mode ``notes_only`` hold back everything but the join
notice: answers, recaps and doc notices go to the owner's apps only. With ``stay_out`` the session
leaves when a guest appears. A web search asked for from the call needs the owner's OK first unless
``tools.web_search`` is ``allow`` or a grant covers this meeting (see :mod:`app.services.approvals`).

v4 (interfaces.md "# v4"): with a signed-in owner (:mod:`app.services.owner`) the owner's requests run
without prompts and guests' actions (web search, doc, whiteboard, posting a recap) wait for the owner's
OK; guests' questions are answered without the web. Transcript lines are attributed to the active
speaker (bot) or to "You"/"Others" (local listening with tagged sources). "Lumi, stop listening" or
``/stop`` from anyone stops transcription at once and leaves. "Lumi, what's on the screen?" describes
the shared screen with the vision model. Earlier meetings with the same people are added to the context.
Join outcomes: declined/removed end the meeting without a fallback; technical failures publish
``fallback_local`` so the desktop app listens on this computer instead.
"""
from __future__ import annotations

import asyncio
import base64
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Callable

import numpy as np

from ..agent.activity import ActivityLog
from ..agent.action_items import from_summary
from ..agent import commands as slash
from ..agent.agent import Answer, MeetingAgent, chat_text
from ..agent.commands import COMMANDS
from ..agent.memory import MeetingMemory
from ..agent.prompts import language_name
from ..agent.semantic import SemanticMemory
from ..agent.specialists import IntentAgent, ListeningAgent, MemoryAgent, TranscriptionAgent, VoiceAgent
from ..agent.untrusted import strip_foreign_urls
from ..agent.wake import is_screen_request, is_stop_request, parse_chat_command
from ..db import Interaction
from ..llm.base import LLMError, VisionUnavailable
from ..meetings import BotCallbacks, JoinError, MeetingBot, build_bot
from ..meetings.extension import ExtensionBridge
from ..speech.audio import SAMPLE_RATE
from ..speech.languages import notes_language, speaks_hindi
from ..speech.tts import speakable
from ..speech.vad import build_segmenter
from . import workspace
from .approvals import GRANTING, ToolApprovals
from .container import Services
from .guests import guest_names
from .history import earlier_context
from .owner import Owner, current_owner, is_owner_request
from .speakers import AudioClock, SpeakerTimeline

log = logging.getLogger(__name__)

BotFactory = Callable[[str, str, str, BotCallbacks], MeetingBot]

HELP_TEXT = (
    "Hi, I'm {name}, an AI assistant taking notes. I'm keeping a transcript and notes of this call; no audio is saved. "
    "To ask me something, say \"{name}, ...\" or type @{name} in chat. Anyone can say \"{name}, stop listening\" "
    "(or type /stop) and I'll stop right away. Commands:\n"
    + " | ".join(f"/{c.name}{' ' + c.usage if c.usage else ''}" for c in COMMANDS if c.in_call)
)
NOTICE_TEXT = (
    "Hi, I'm {name}, an AI assistant taking notes for {owner}. I'm keeping a transcript and notes of this call; "
    "no audio is saved. To ask me something, say \"{name}, ...\" or type @{name} in chat. Anyone can say "
    "\"{name}, stop listening\" (or type /stop) and I'll stop right away. Type /help for more."
)
# the same notice in Hindi, added for Hindi and Hinglish meetings; worded without grammatical gender
NOTICE_HI = (
    "नमस्ते, मैं {name} हूँ, नोट्स लेने वाला एक AI असिस्टेंट{for_owner}। इस कॉल की ट्रांसक्रिप्ट और नोट्स बन रहे हैं; "
    "कोई ऑडियो सेव नहीं होता। मुझसे कुछ पूछने के लिए \"{name}, ...\" कहें या चैट में @{name} लिखें। कोई भी "
    "\"{name}, सुनना बंद करो\" कहे या /stop लिखे, तो सुनना उसी समय बंद हो जाएगा।"
)
# v5: people who join after Lumi never see the chat notice (Meet and Teams don't show earlier chat to late
# joiners), so they get a short one, batched and at most every LATE_NOTICE_GAP_S
LATE_NOTICE = ("Hi {names}: I'm {name}, an AI assistant taking notes{for_owner} in this call. No audio is saved. "
               "Anyone can say \"{name}, stop listening\" or type /stop and I'll stop right away.")
LATE_NOTICE_HI = "{name} इस कॉल के नोट्स लेने वाला AI असिस्टेंट है; कोई ऑडियो सेव नहीं होता। रोकने के लिए \"{name}, सुनना बंद करो\" कहें या /stop लिखें।"
LATE_NOTICE_GRACE_S = 20.0  # names listed this soon after the join notice saw it
LATE_NOTICE_BATCH_S = 15.0  # wait for others joining at about the same time
LATE_NOTICE_GAP_S = 120.0
LATE_NOTICE_MAX_NAMES = 5
APPROVAL_LINE = "I'd need to search the web for that. Waiting for an OK."
APPROVAL_LINES = {  # posted in chat while a guest's action waits for the owner's OK
    "web_search": APPROVAL_LINE,
    "create_doc": "I'd need an OK from {owner} to start a doc. Waiting for it.",
    "create_board": "I'd need an OK from {owner} to start a whiteboard. Waiting for it.",
    "share_recap": "I'd need an OK from {owner} to share a recap here. Waiting for it.",
}
DENIED_LINES = {
    "create_doc": "{owner} didn't OK a new doc, so I didn't start one.",
    "create_board": "{owner} didn't OK a whiteboard, so I didn't start one.",
    "share_recap": "{owner} didn't OK sharing a recap here, so I kept it to their notes.",
}
STOPPED_LINE = "I've stopped listening."
MUTED_NOTE = "The host muted Lumi. It answers in the chat only."
NO_VISION = ("I can't look at the screen with the language model I'm using right now. "
             "A model that can see pictures is needed for that.")
NO_SCREEN = "Nobody seems to be sharing their screen right now."
NO_SCREEN_PICTURE = ("I don't have a picture of the screen. Share the screen with Lumi from the extension or the "
                     "Lumi app, and ask again.")
SCREEN_MAX_AGE_S = 60.0
SCREEN_WAIT_S = 8.0
SCREEN_MAX_BYTES = 5 * 1024 * 1024
SOURCE_SPEAKERS = {"mic": "You", "system": "Others"}  # local listening with tagged sources
GUEST_TOOLS = ("web_search", "create_doc", "create_board", "share_recap")
ARTIFACT_LINE = "I started \"{title}\". It's on this meeting's page in Lumi."
GUEST_LEFT = "An outside guest joined"
OWNER_CHANNELS = ("dashboard", "extension", "desktop")  # typed by the owner in their own app: counts as approval
ACTIVE = {"pending", "launching", "joining", "waiting_admission", "in_meeting", "ending"}
MAX_PARTICIPANTS = 300


class PolicyError(ValueError):
    pass


class MeetingSession:
    def __init__(self, meeting_id: str, services: Services, bot_factory: BotFactory | None = None):
        self.id = meeting_id
        self.s = services
        cfg = services.settings
        rt = services.runtime.current()
        m = services.db.get_meeting(meeting_id)
        assert m is not None
        self.meeting = m
        self.bot_name = m.bot_name
        self.activity = ActivityLog(services.db, services.bus, meeting_id)
        self.semantic: SemanticMemory | None = None
        if services.embedder is not None and services.vector_store is not None:
            self.semantic = SemanticMemory(meeting_id, services.embedder, services.vector_store, activity=self.activity,
                                           chunk_chars=cfg.memory_chunk_chars, overlap=cfg.memory_chunk_overlap)
        self.agent = MeetingAgent(services.llm, services.search, services.reader, name=m.bot_name,
                                  memory=MeetingMemory(cfg.llm_context_chars), search_results=rt.search.results,
                                  pages_to_read=rt.search.pages_to_read, max_spoken_chars=cfg.max_spoken_chars,
                                  context_chars=cfg.llm_context_chars, activity=self.activity,
                                  pipeline=services.pipeline, semantic=self.semantic,
                                  record_search=self._record_search, search_options=services.search_options,
                                  memory_top_k=cfg.memory_top_k)
        self.intent = IntentAgent(m.bot_name, self.activity, followup_window_s=cfg.followup_window_s,
                                  duplicate_window_s=cfg.duplicate_window_s, min_question_chars=cfg.min_question_chars)
        self.detector = self.intent.detector
        self.segmenter = build_segmenter(rt.audio.vad_engine, threshold_db=rt.audio.vad_threshold_db,
                                         speech_prob=cfg.vad_speech_prob, min_speech_ms=cfg.vad_min_speech_ms,
                                         silence_ms=rt.audio.vad_silence_ms, max_segment_s=cfg.vad_max_segment_s)
        self.listening = ListeningAgent(self.segmenter, self.activity, self.segmenter.engine)
        self.transcription = TranscriptionAgent(services.stt, services.stt_slots, self.activity)
        self.voice = VoiceAgent(services.tts, self.activity, cfg.max_spoken_chars)
        self.memory_agent = MemoryAgent(self.semantic)
        self.summary_language = rt.language.summary_language
        self._bot_factory = bot_factory or (lambda platform, url, name, cb: build_bot(
            platform, url, name, cb, cfg, bot=services.runtime.current().bot))
        self.bot: MeetingBot | None = None
        self._audio_q: asyncio.Queue[np.ndarray | None] = asyncio.Queue(maxsize=400)
        self._utt_q: asyncio.Queue = asyncio.Queue(maxsize=50)
        self._tasks: set[asyncio.Task] = set()
        self._answer_lock = asyncio.Lock()
        self._stop = asyncio.Event()
        self._samples = 0
        self._started = time.monotonic()
        self._segments_since_notes = 0
        self.dropped_chunks = 0
        self.approvals = ToolApprovals(meeting_id, self._publish)
        self._removed_items: list[str] = []  # Lumi items a person deleted: never added back
        self._calendar_guests = list(m.guests or [])  # outside attendees known from the calendar
        self._stop_reason = ""
        # v4
        self._listening = True  # False after "stop listening": audio and pending lines are dropped
        self._greeted_at: float | None = None  # monotonic time of the join notice (v5 late-joiner notice)
        self._known_people: set[str] = set()
        self._late_pending: list[str] = []
        self._late_task: asyncio.Task | None = None
        self._last_late_notice = 0.0
        self._end_status: tuple[str, str] | None = None  # (status, detail) that overrides the normal "ended"
        self.join_outcome = ""
        self.muted_by_host = False
        self.speakers = SpeakerTimeline()
        self.audio_clock = AudioClock()
        self._source_listeners: dict[str, ListeningAgent] = {}
        self._source_samples: dict[str, int] = {}
        self._screen: tuple[bytes, str, float] | None = None  # (picture, mime, monotonic time) from the extension
        self._screen_event = asyncio.Event()
        self._earlier_ids: list[str] = []
        self._earlier_key: frozenset[str] = frozenset()

    # ----------------------------------------------------------------- helpers
    @property
    def policy(self) -> str:
        return self.meeting.response_policy or "auto"

    @property
    def mode(self) -> str:
        return self.meeting.mode or "bot"

    @property
    def guests_hold(self) -> bool:
        """Outside guests are in the call and the guest mode is notes_only: post nothing but the notice."""
        return bool(self.meeting.guests) and (self.meeting.guest_mode or "notes_only") == "notes_only"

    def refresh_meeting(self) -> None:
        m = self.s.db.get_meeting(self.id)
        if m is not None:
            self.meeting = m

    @property
    def owner(self) -> Owner | None:
        """The signed-in account (None: nobody signed in, everyone is treated as in v3)."""
        return current_owner(self.s)

    def owner_label(self) -> str:
        o = self.owner
        return (o.name or o.email) if o else "the owner"

    def is_owner(self, asker: str, channel: str) -> bool | None:
        """True/False with a signed-in owner; None without one (v3 behaviour: nobody is told apart)."""
        o = self.owner
        if o is None:
            return None
        return is_owner_request(asker, channel, o)

    @property
    def bridge(self) -> ExtensionBridge | None:
        return self.bot if isinstance(self.bot, ExtensionBridge) else None

    def _publish(self, kind: str, data: Any) -> None:
        self.s.bus.publish(self.id, kind, data)

    def _spawn(self, coro, name: str = "") -> asyncio.Task:
        t = asyncio.create_task(coro, name=name or None)
        self._tasks.add(t)
        t.add_done_callback(self._task_done)
        return t

    def _task_done(self, t: asyncio.Task) -> None:
        self._tasks.discard(t)
        if not t.cancelled() and t.exception() is not None:
            log.error("meeting %s task failed", self.id, exc_info=t.exception())

    async def _set_status(self, status: str, detail: str = "", **extra: Any) -> None:
        m = self.s.db.update_meeting(self.id, status=status, status_detail=detail, **extra)
        if m is not None:
            self.meeting = m
            self._publish("status", self.meeting_dict(m))

    def meeting_dict(self, m=None) -> dict[str, Any]:  # noqa: ANN001
        """The meeting as published, with the live session's ``join_outcome`` (v4) when known."""
        d = (m or self.meeting).to_dict()
        if self.join_outcome and "join_outcome" not in d:
            d["join_outcome"] = self.join_outcome
        return d

    def _record_search(self, query: str, cached: bool, latency_ms: int, sources: list[dict[str, Any]]) -> None:
        self.s.db.add_search(meeting_id=self.id, query=query[:2000], cached=cached, latency_ms=latency_ms, results=sources)

    def _make_bot(self, callbacks: BotCallbacks) -> MeetingBot:
        m = self.meeting
        if self.mode in ("extension", "local"):
            bridge = ExtensionBridge(m.platform, m.url, m.bot_name, callbacks, meeting_id=self.id,
                                     idle_timeout_s=self.s.settings.extension_idle_timeout_s)
            bridge.on_source_audio = self._on_source_audio  # per-chunk "mic"/"system" (stream protocol, v4)
            return bridge
        return self._bot_factory(m.platform, m.url, m.bot_name, callbacks)

    def _callbacks(self) -> BotCallbacks:
        cb = BotCallbacks(on_audio=self._on_audio, on_chat=self._on_chat, on_status=self._on_bot_status)
        # v4 callbacks (optional, default no-op in BotCallbacks); set as attributes so bots built against an
        # older BotCallbacks still get them
        cb.on_speaker = self._on_speaker  # type: ignore[attr-defined]
        cb.on_participants = self._on_participants  # type: ignore[attr-defined]
        cb.on_event = self._on_event  # type: ignore[attr-defined]
        return cb

    # ----------------------------------------------------------------- lifecycle
    async def run(self) -> None:
        m = self.meeting
        callbacks = self._callbacks()
        try:
            self.bot = self._make_bot(callbacks)
        except Exception as e:  # noqa: BLE001
            await self._set_status("failed", str(e), ended_at=datetime.now(timezone.utc))
            return
        workers = [self._spawn(self._vad_worker(), "vad"), self._spawn(self._stt_worker(), "stt")]
        try:
            await self.bot.start()
        except JoinError as e:
            await self._join_failed(e)
            await self._shutdown_workers(workers)
            return
        except asyncio.CancelledError:
            await self._shutdown_workers(workers)
            raise
        self.join_outcome = "joined"
        joined_at = getattr(self.bot, "joined_at", None) or getattr(self.bot, "_joined_at", None)
        self.speakers.joined(joined_at if isinstance(joined_at, (int, float)) and joined_at > 0 else None)
        detail = {"extension": "Listening through the browser extension",
                  "local": "Listening on this computer"}.get(self.mode, "Listening")
        await self._set_status("in_meeting", detail, started_at=m.started_at or datetime.now(timezone.utc))
        self.activity.record("coordinator", "start", f"{self.mode} session, policy {self.policy}, "
                                                     f"{self.segmenter.engine} VAD")
        self._started = time.monotonic()
        if self._should_greet():
            self._spawn(self._bot_chat(self.join_notice(), notice=True), "hello")
            self._greeted_at = time.monotonic()
        self._apply_guest_mode()
        self.refresh_earlier_meetings()
        ended = asyncio.create_task(self.bot.wait_until_ended())
        stop = asyncio.create_task(self._stop.wait())
        done, _ = await asyncio.wait({ended, stop}, return_when=asyncio.FIRST_COMPLETED)
        if stop in done:
            await self.bot.leave()
            reason = await ended
        else:
            stop.cancel()
            reason = ended.result()
        outcome = getattr(self.bot, "outcome", "") or ""
        if outcome == "removed" and self._end_status is None:
            self._end_status = ("ended", "The host removed Lumi from the call.")
        reason = self._stop_reason or reason
        self.approvals.cancel_all()
        await self._set_status("ending", reason or "Meeting ended")
        await self._shutdown_workers(workers)
        await self.finalize(reason or "Meeting ended")

    def join_notice(self) -> str:
        """The chat notice when Lumi joins: an AI assistant taking notes for the owner; no audio saved;
        how to ask; anyone can say "Lumi, stop listening"."""
        o = self.owner
        owner = (o.name or o.email) if o is not None else ""
        text = NOTICE_TEXT.format(name=self.bot_name, owner=owner) if owner else HELP_TEXT.format(name=self.bot_name)
        if speaks_hindi(self.meeting.language):
            # Hindi and Hinglish meetings: everyone should understand what Lumi is and how to stop it
            text += "\n\n" + NOTICE_HI.format(name=self.bot_name, for_owner=f" ({owner} के लिए)" if owner else "")
        return text

    async def _join_failed(self, e: JoinError) -> None:
        """Join outcomes (v4): the host said no / took Lumi out -> stay out, tell the user, no fallback;
        a technical failure or a meeting that needs a signed-in account -> fall back to local listening."""
        outcome = str(getattr(e, "outcome", "") or "") or "failed:unknown"
        self.join_outcome = outcome
        now = datetime.now(timezone.utc)
        msg = str(e) or "Lumi couldn't join"
        if outcome == "declined":
            detail = str(e) or f"The host didn't let {self.bot_name} in."
            await self._set_status("ended", detail, ended_at=now)
            self.activity.record("coordinator", "join", f"declined by the host: {msg[:150]}", status="skipped")
            return
        if outcome in ("removed", "ended"):
            detail = "The host removed Lumi from the call." if outcome == "removed" else "The call had already ended."
            await self._set_status("ended", detail, ended_at=now)
            return
        await self._set_status("failed", msg, ended_at=now)
        reason = "auth_required" if outcome == "auth_required" else outcome
        self.activity.record("coordinator", "join", f"could not join ({reason}): {msg[:150]}; "
                                                    "falling back to listening on this computer", status="error")
        if self.mode == "bot":
            self._publish("fallback_local", {"meeting_id": self.id, "reason": reason, "detail": msg[:300],
                                             "url": self.meeting.url, "platform": self.meeting.platform,
                                             "title": self.meeting.title})

    def _should_greet(self) -> bool:
        if not self.meeting.chat_replies or self.policy == "silent":
            return False
        # a bot is its own visible participant; in extension mode the text would be typed as the user;
        # a local (desktop) session cannot post into the call at all
        return self.mode == "bot" or (self.mode == "extension" and self.policy == "auto")

    async def _shutdown_workers(self, workers: list[asyncio.Task]) -> None:
        await self._audio_q.put(None)
        try:
            await asyncio.wait_for(asyncio.gather(*workers, return_exceptions=True), timeout=120)
        except asyncio.TimeoutError:
            for w in workers:
                w.cancel()
        pending = [t for t in self._tasks if not t.done()]
        if pending:
            await asyncio.wait(pending, timeout=60)

    async def stop(self, reason: str = "") -> None:
        if reason and not self._stop_reason:
            self._stop_reason = reason
        self._stop.set()

    async def finalize(self, reason: str) -> None:
        try:
            await self.memory_agent.flush()
        except Exception as e:  # noqa: BLE001
            log.info("memory flush failed: %s", e)
        segs = self.s.db.segments(self.id)
        lines = [f"{s.speaker}: {s.text}" for s in segs if s.source in ("audio", "chat")]
        for it in self.s.db.interactions(self.id):
            if it.status in ("answered", "approved"):
                lines.append(f"{self.bot_name} (AI) answered '{it.question}': {it.answer}")
        summary: dict[str, Any] | None = None
        try:
            async with self.s.llm_slots:
                summary = await self.agent.summarize_meeting(
                    "\n".join(lines), notes_language(self.meeting.language, self.summary_language))
            self._publish("summary", summary)
        except Exception as e:  # noqa: BLE001
            log.warning("summary failed: %s", e)
            summary = {"title": "Summary unavailable", "overview": f"The summary could not be generated: {e}",
                       "key_points": [], "decisions": [], "action_items": [], "open_questions": [], "topics": []}
        self.activity.record("coordinator", "end", reason[:200])
        workspace.merge_lumi_items(self.s, self.id, from_summary(summary), self._removed_items)
        if self.agent.memory.notes:
            workspace.save_lumi_notes(self.s, self.id, self.agent.memory.notes)
        status, detail = self._end_status or ("ended", reason)
        await self._set_status(status, detail, ended_at=datetime.now(timezone.utc), summary=summary)

    async def _on_bot_status(self, status: str, detail: str) -> None:
        if status != "in_meeting":  # in_meeting is set by run() with started_at
            await self._set_status(status, detail)

    # ----------------------------------------------------------------- v4 bot callbacks
    def _on_speaker(self, name: str, start: float, end: float | None) -> None:
        """Active speaker changes (monotonic seconds since the bot joined)."""
        if self._stop.is_set():
            return
        self.speakers.on_speaker(name, start, end)

    def _on_participants(self, names: list[str]) -> None:
        if not self._stop.is_set():
            self.set_participants([n for n in names if isinstance(n, str)])

    async def _on_event(self, kind: str, detail: dict[str, Any] | None = None) -> None:
        """``muted_by_host``, ``platform_changed``, ``rejoining``, ``removed`` (and informational ones)."""
        detail = dict(detail or {})
        if kind == "muted_by_host":
            self.muted_by_host = True
            self._publish("muted_by_host", {"meeting_id": self.id, **detail})
            self.activity.record("voice", "muted", "the host muted Lumi: answers go to the chat only", status="skipped")
            self._publish("error", {"message": MUTED_NOTE, "kind": "muted_by_host"})  # tells the owner's apps
        elif kind == "unmuted":
            self.muted_by_host = False
            self._publish("unmuted", {"meeting_id": self.id})
        elif kind == "platform_changed":
            self._publish("platform_changed", {"platform": detail.get("platform") or self.meeting.platform,
                                               "missing": list(detail.get("missing") or [])})
            self.activity.record("coordinator", "platform_changed",
                                 f"meeting page changed; missing: {', '.join(map(str, detail.get('missing') or []))}",
                                 status="error")
        elif kind == "rejoining":
            self._publish("rejoining", {"attempt": int(detail.get("attempt") or 1)})
            self.activity.record("coordinator", "rejoining", f"connection lost; rejoining (attempt "
                                                             f"{detail.get('attempt') or 1})", status="skipped")
        elif kind == "removed":
            self.join_outcome = "removed"
            self._end_status = ("ended", "The host removed Lumi from the call.")
            self._publish("removed", {"meeting_id": self.id})
        else:
            self._publish(kind if re.fullmatch(r"[a-z_]{1,40}", kind or "") else "bot_event", detail)

    # ----------------------------------------------------------------- audio
    def _on_audio(self, audio: np.ndarray) -> None:
        self._on_source_audio("", audio)

    def _on_source_audio(self, source: str, audio: np.ndarray) -> None:
        """A chunk of 16 kHz audio. ``source``: "" (one stream: the bot, the extension tab, untagged local
        capture), "mic" or "system" (local listening with tagged sources, each with its own detector)."""
        if not self._listening:
            return
        try:
            self._audio_q.put_nowait((source, audio))
        except asyncio.QueueFull:
            self.dropped_chunks += 1

    def _listener(self, source: str) -> ListeningAgent:
        if not source:
            return self.listening
        agent = self._source_listeners.get(source)
        if agent is None:
            rt = self.s.runtime.current()
            cfg = self.s.settings
            seg = build_segmenter(rt.audio.vad_engine, threshold_db=rt.audio.vad_threshold_db,
                                  speech_prob=cfg.vad_speech_prob, min_speech_ms=cfg.vad_min_speech_ms,
                                  silence_ms=rt.audio.vad_silence_ms, max_segment_s=cfg.vad_max_segment_s)
            agent = self._source_listeners[source] = ListeningAgent(seg, self.activity, seg.engine)
        return agent

    async def _vad_worker(self) -> None:
        while True:
            item = await self._audio_q.get()
            if item is None:
                for source, agent in [("", self.listening), *self._source_listeners.items()]:
                    last = agent.flush() if self._listening else None
                    if last is not None:
                        await self._utt_q.put((source, last))
                await self._utt_q.put(None)
                return
            source, chunk = item if isinstance(item, tuple) else ("", item)
            if not self._listening:
                continue
            n = self._source_samples.get(source, 0) + chunk.size
            self._source_samples[source] = n
            self._samples = max(self._source_samples.values())
            if not source:
                self.audio_clock.add(n / SAMPLE_RATE, time.monotonic())
            for utt in await self._listener(source).feed(chunk):
                try:
                    self._utt_q.put_nowait((source, utt))
                except asyncio.QueueFull:
                    log.warning("meeting %s: transcription is falling behind, dropping audio", self.id)

    def speaker_for(self, source: str, start_s: float, duration_s: float) -> str:
        """Who said an utterance: "You"/"Others" for tagged local sources; for a bot, the participant who
        was the active speaker longest during it; else "Participant"."""
        if source in SOURCE_SPEAKERS:
            return SOURCE_SPEAKERS[source]
        if self.speakers.known:
            a, b = self.audio_clock.wall(start_s), self.audio_clock.wall(start_s + duration_s)
            if a is not None and b is not None:
                return self.speakers.who(a - 0.2, b + 0.2)
        return "Participant"

    async def _stt_worker(self) -> None:
        while True:
            item = await self._utt_q.get()
            if item is None:
                return
            source, utt = item if isinstance(item, tuple) else ("", item)
            if not self._listening:
                continue  # stopped listening: queued audio is dropped, never transcribed
            try:
                tr = await self.transcription.transcribe(utt.audio, language=self.meeting.language or None,
                                                         hotwords=self.bot_name)
            except Exception as e:  # noqa: BLE001
                log.warning("transcription failed: %s", e)
                self._publish("error", {"message": f"Transcription failed: {e}"})
                continue
            if tr.text and self._listening:
                await self.on_transcript(tr.text, tr.language, utt.start_s, utt.duration_s,
                                         speaker=self.speaker_for(source, utt.start_s, utt.duration_s))

    # ----------------------------------------------------------------- transcript and addressing
    async def on_transcript(self, text: str, language: str = "", start_s: float = 0.0, duration_s: float = 0.0,
                            speaker: str = "Participant") -> None:
        if not self._listening:
            return
        seg = self.s.db.add_segment(self.id, text=text, language=language, offset_s=start_s, duration_s=duration_s,
                                    speaker=speaker[:120] or "Participant", source="audio")
        self._publish("segment", seg.to_dict())
        self.agent.memory.add(speaker, text)
        self._spawn(self.memory_agent.remember(speaker, text, start_s), "remember")
        self._after_line(seg.id, text, language)

        intent = self.intent.on_utterance(text)
        if intent.action == "answer" and is_stop_request(intent.question):
            await self.stop_listening(by=speaker or "Participant")  # at once: no queue, no model call
        elif intent.action == "answer":
            self._spawn(self.handle_request(intent.question, asker=speaker, channel="voice", language=language))
        elif intent.action == "ack":
            self._spawn(self._acknowledge())

    def _after_line(self, seg_id: int, text: str, language: str) -> None:
        if self.meeting.translate_to and (language or "")[:2] != self.meeting.translate_to[:2]:
            self._spawn(self._translate_segment(seg_id, text))
        self._count_for_notes()

    def _count_for_notes(self) -> None:
        """Spoken lines and chat messages both feed the live notes and action items."""
        self._segments_since_notes += 1
        if self._segments_since_notes >= self.s.settings.summary_refresh_segments:
            self._segments_since_notes = 0
            self._spawn(self._refresh_notes())

    async def _acknowledge(self) -> None:
        if self.policy == "auto" and self.meeting.voice_replies and self.bot and not self.guests_hold:
            await self._say("Yes?")

    async def _translate_segment(self, seg_id: int, text: str) -> None:
        try:
            async with self.s.llm_slots:
                tr = await self.agent.translate(text, self.meeting.translate_to)
        except Exception as e:  # noqa: BLE001
            log.info("translation failed: %s", e)
            return
        seg = self.s.db.update_segment(seg_id, translation=tr)
        if seg:
            self._publish("segment_update", seg.to_dict())
        if self.meeting.post_translations and self.policy == "auto" and self.bot:
            await self._bot_chat(f"[{self.meeting.translate_to}] {tr}")

    async def _refresh_notes(self) -> None:
        """Rolling notes (unless a person's edit locked them) and the live action items."""
        try:
            async with self.s.llm_slots:
                notes = await self.agent.update_notes()
            m = workspace.save_lumi_notes(self.s, self.id, notes)
            if m is not None:
                self.meeting = m
        except Exception as e:  # noqa: BLE001
            log.info("note refresh failed: %s", e)
        await self._refresh_action_items()

    async def _refresh_action_items(self) -> None:
        try:
            current = self.s.db.get_meeting(self.id)
            known = [i.get("text", "") for i in ((current.action_items if current else None) or [])]
            async with self.s.llm_slots:
                found = await self.agent.extract_action_items(known)
        except Exception as e:  # noqa: BLE001
            log.info("action item refresh failed: %s", e)
            return
        m, _changed = workspace.merge_lumi_items(self.s, self.id, found, self._removed_items)
        if m is not None:
            self.meeting = m

    def forget_items(self, texts: list[str]) -> None:
        """Lumi items a person deleted: they are not added back."""
        self._removed_items.extend(t for t in texts if t)

    async def current_notes(self) -> str:
        """The notes so far: the person's version when they are locked, else freshly updated by Lumi."""
        self.refresh_meeting()
        if self.meeting.notes_locked:
            return self.meeting.running_summary or ""
        if not self.agent.memory.lines:
            return self.meeting.running_summary or ""
        async with self.s.llm_slots:
            notes = await self.agent.recap()
        m = workspace.save_lumi_notes(self.s, self.id, notes)
        if m is not None:
            self.meeting = m
        return notes

    # ----------------------------------------------------------------- answering
    def _delivery(self, broadcast: bool, explicit: bool) -> str:
        """post | suggest | private"""
        if not broadcast or self.policy == "silent" or self.guests_hold:
            return "private"
        if self.policy == "auto" or explicit:
            return "post"
        return "suggest"

    async def handle_request(self, question: str, *, asker: str = "Participant", channel: str = "voice",
                             language: str = "", force_search: bool = False, broadcast: bool = True,
                             reply_by_voice: bool | None = None, explicit: bool = False) -> Answer | None:
        """Answer a question. ``broadcast``: the answer is meant for the meeting (subject to the policy);
        ``explicit``: a person asked from the dashboard to post it, which counts as approval."""
        if channel in ("voice", "chat") and is_stop_request(question):
            await self.stop_listening(by=asker)
            return None
        if not self._listening:
            return None
        if channel in ("voice", "chat") and self.intent.is_duplicate(question):
            return None
        owner = self.is_owner(asker, channel)  # None: nobody signed in (v3 behaviour)
        if is_screen_request(question):
            return await self._screen_request(question, asker=asker, channel=channel, broadcast=broadcast,
                                              language=language)
        kind = IntentAgent.request_kind(question) if channel in ("voice", "chat", "extension") else None
        if kind == "recap":
            return await self._recap_request(question, asker=asker, channel=channel, broadcast=broadcast)
        if kind in ("doc", "whiteboard"):
            return await self._artifact_request(kind, question, asker=asker, channel=channel, broadcast=broadcast)
        async with self._answer_lock:
            delivery = self._delivery(broadcast, explicit)
            speak_it = delivery == "post" and self._voice_ok(reply_by_voice)
            self._publish("thinking", {"question": question, "asker": asker, "channel": channel})
            spoke_filler = False

            async def progress(stage: str) -> None:
                nonlocal spoke_filler
                self._publish("progress", {"question": question, "stage": stage})
                if speak_it and not spoke_filler and self.bot:
                    spoke_filler = True
                    self._spawn(self._say("Let me look that up."))

            async def allow_search(query: str) -> str:
                # waiting for the owner can take a while: give the model slot back meanwhile
                self.s.llm_slots.release()
                try:
                    return await self._search_permission(question, query, asker=asker, channel=channel,
                                                         owner=owner, explicit_search=force_search)
                finally:
                    await asyncio.shield(self.s.llm_slots.acquire())

            async with self.s.llm_slots:
                ans = await self.agent.answer(question, asker=asker, language=language, force_search=force_search,
                                              progress=progress, allow_search=allow_search)
            it = self._store_answer(question, ans.text, ans.sources, asker=asker, channel=channel,
                                    used_search=ans.used_search, grounded=ans.grounded, latency_ms=ans.latency_ms,
                                    suggested=delivery == "suggest")
            ans_id = it.id
            if delivery == "post" and self.bot:
                if self.meeting.chat_replies or channel == "chat" or self.muted_by_host:
                    await self._bot_chat(ans.chat_text(), ans_id)
                if speak_it:
                    await self._say(ans.spoken, ans_id)
            self.intent.answered()
            ans.interaction_id = ans_id
            ans.status = it.status
            return ans

    def _voice_ok(self, reply_by_voice: bool | None) -> bool:
        if self.muted_by_host:
            return False  # the host muted Lumi: chat only
        return bool(self.meeting.voice_replies if reply_by_voice is None else reply_by_voice)

    # ----------------------------------------------------------------- tool approvals
    async def _search_permission(self, question: str, query: str, *, asker: str, channel: str,
                                 owner: bool | None = None, explicit_search: bool = False) -> str:
        """allow | deny | never | guest: may Lumi search the web for this question?

        ``owner`` None (nobody signed in) keeps the v3 rules. With a signed-in owner: the owner's requests
        search without a prompt; a guest's question is answered without the web ("guest"), and a guest's
        explicit ``/search`` asks the owner first."""
        tools = self.s.runtime.current().tools
        if tools.web_search == "never":
            return "never"
        if tools.web_search == "allow":
            return "allow"
        if owner is True:
            return "allow"
        if owner is None and channel in OWNER_CHANNELS:
            return "allow"
        if owner is False and not explicit_search:
            return "guest"
        ok = await self._ask_owner("web_search", question, query, asker=asker, channel=channel)
        return "allow" if ok else "deny"

    def _granted(self, tool: str) -> bool:
        tools = self.s.runtime.current().tools
        if getattr(tools, tool, "ask") == "allow":
            return True
        self.refresh_meeting()
        return (self.meeting.tool_grants or {}).get(tool) in GRANTING

    async def _ask_owner(self, tool: str, question: str, query: str = "", *, asker: str, channel: str) -> bool:
        """Open a tool approval for the owner and wait for it; True when they allowed it."""
        if self._granted(tool):
            return True
        tools = self.s.runtime.current().tools
        a = self.approvals.open(tool=tool, question=question, query=query or question, asker=asker, channel=channel,
                                timeout_s=tools.approval_timeout_s)
        what = {"web_search": f"a web search: {query[:100]}", "create_doc": "a new doc",
                "create_board": "a new whiteboard", "share_recap": "posting a recap"}.get(tool, tool)
        self.activity.record("coordinator", "tool_approval", f"asked {self.owner_label()} to allow {what}"
                                                             f"{f' (asked by {asker})' if asker else ''}")
        if self.policy == "auto" and self.meeting.chat_replies and self.bot and not self.guests_hold:
            line = APPROVAL_LINES.get(tool, APPROVAL_LINE)
            o = self.owner
            self._spawn(self._bot_chat(line.format(owner=(o.first_name or o.name) if o else "the owner")),
                        "approval-line")
        decision = await self.approvals.wait(a)
        allowed = decision in ("once", "meeting", "always")
        self.activity.record("coordinator", "tool_approval", f"{tool}: {decision}", status="ok" if allowed else "skipped")
        return allowed

    def decide_tool(self, approval_id: str, decision: str) -> dict[str, Any]:
        """The owner's answer to a tool approval. Raises KeyError or ApprovalError."""
        a = self.approvals.decide(approval_id, decision)
        grants = dict(self.meeting.tool_grants or {})
        grants[a.tool] = decision
        m = self.s.db.update_meeting(self.id, tool_grants=grants)
        if m is not None:
            self.meeting = m
            self._publish("status", self.meeting_dict(m))
        if decision == "always" and a.tool in GUEST_TOOLS:
            self.s.runtime.update({"tools": {a.tool: "allow"}})
        return a.to_dict()

    # ----------------------------------------------------------------- recap and artifacts
    async def share_recap(self, *, post: bool, asker: str = "Dashboard", channel: str = "dashboard",
                          explicit: bool = True, question: str = "/recap") -> tuple[str, bool, Interaction | None]:
        """Notes so far plus open action items; with ``post`` delivered under the policy and guest mode."""
        notes = await self.current_notes()
        if self.agent.memory.lines:
            await self._refresh_action_items()
        text = workspace.recap_text(notes, list(self.meeting.action_items or []))
        if not post:
            return text, False, None
        delivery = self._delivery(True, explicit)
        it = self._store_answer(question, text, [], asker=asker, channel=channel, suggested=delivery == "suggest")
        posted = False
        if delivery == "post" and self.bot:
            posted = await self._bot_chat(text, it.id)
        self.activity.record("summary", "recap", f"recap for {asker or channel}: "
                                                 f"{'posted in the call' if posted else delivery}")
        return text, posted, it

    async def _guest_action_allowed(self, tool: str, request: str, *, asker: str, channel: str) -> bool:
        """With a signed-in owner, an action a guest asks for in the call waits for the owner's OK."""
        if channel not in ("voice", "chat") or self.is_owner(asker, channel) is not False:
            return True
        return await self._ask_owner(tool, request, asker=asker, channel=channel)

    async def _declined_action(self, tool: str, request: str, *, asker: str, channel: str) -> Answer:
        o = self.owner
        line = DENIED_LINES[tool].format(owner=(o.first_name or o.name) if o else "The owner")
        await self._deliver_text(request, line, asker=asker, channel=channel)
        self.intent.answered()
        return Answer(line, line, action="declined", status="answered")

    async def _recap_request(self, question: str, *, asker: str, channel: str, broadcast: bool) -> Answer:
        if broadcast and not await self._guest_action_allowed("share_recap", question, asker=asker, channel=channel):
            return await self._declined_action("share_recap", question, asker=asker, channel=channel)
        text, _posted, it = await self.share_recap(post=broadcast, asker=asker, channel=channel, explicit=False,
                                                   question=question)
        if it is None:  # a private request (extension): store the answer for the owner's apps
            it = self._store_answer(question, text, [], asker=asker, channel=channel)
        self.intent.answered()
        return Answer(text, speakable(text, self.s.settings.max_spoken_chars), action="summarize",
                      interaction_id=it.id, status=it.status)

    async def _artifact_request(self, kind: str, request: str, *, asker: str, channel: str, broadcast: bool) -> Answer:
        tool = "create_doc" if kind == "doc" else "create_board"
        if not await self._guest_action_allowed(tool, request, asker=asker, channel=channel):
            return await self._declined_action(tool, request, asker=asker, channel=channel)
        art = self.s.artifacts.create(self.id, kind, request, requested_by=asker,
                                      context=self.agent.memory.context(self.s.settings.llm_context_chars // 2),
                                      language=notes_language(self.meeting.language), bot_name=self.bot_name)
        line = ARTIFACT_LINE.format(title=art["title"])
        self.activity.record("coordinator", "artifact", f"{kind} \"{art['title']}\" for {asker or channel}")
        delivery = self._delivery(broadcast, False)
        it = self._store_answer(request, line, [], asker=asker, channel=channel, suggested=delivery == "suggest")
        if delivery == "post" and self.bot:
            await self._bot_chat(line, it.id)
        self.intent.answered()
        return Answer(line, line, action=kind, interaction_id=it.id, status=it.status)

    def _store_answer(self, question: str, text: str, sources: list[dict[str, Any]], *, asker: str, channel: str,
                      used_search: bool = False, grounded: bool = False, latency_ms: int = 0,
                      suggested: bool = False) -> Interaction:
        it = self.s.db.add_interaction(self.id, channel=channel, asked_by=asker[:120], question=question, answer=text,
                                       sources=sources, used_search=used_search, grounded=grounded,
                                       latency_ms=latency_ms, status="suggested" if suggested else "answered")
        if suggested:
            self._publish("suggestion", it.to_dict())
        else:
            self._publish("interaction", it.to_dict())
            self._add_assistant_segment(text)
        return it

    def _add_assistant_segment(self, text: str) -> None:
        seg = self.s.db.add_segment(self.id, text=text, speaker=f"{self.bot_name} (AI)", source="assistant",
                                    offset_s=self._now_offset())
        self._publish("segment", seg.to_dict())

    async def _deliver_text(self, question: str, text: str, *, asker: str, channel: str = "chat") -> None:
        """Deliver a non-search reply (recap, translation) under the response policy."""
        delivery = self._delivery(True, False)
        it = self._store_answer(question, text, [], asker=asker, channel=channel, suggested=delivery == "suggest")
        if delivery == "post" and self.bot:
            await self._bot_chat(text, it.id)

    async def approve(self, interaction_id: int, chat: bool = True, voice: bool = False) -> dict[str, Any]:
        it = self.s.db.get_interaction(interaction_id)
        if it is None or it.meeting_id != self.id:
            raise KeyError(interaction_id)
        if it.status != "suggested":
            raise PolicyError(f"Interaction is {it.status}, not a pending suggestion")
        if self.policy == "silent":
            raise PolicyError("The meeting is in silent mode; nothing is posted into it")
        if self.guests_hold:
            raise PolicyError("Outside guests are in the call; Lumi only takes notes")
        it = self.s.db.update_interaction(interaction_id, status="approved")
        assert it is not None
        self._publish("interaction", it.to_dict())
        self._add_assistant_segment(it.answer)
        self.activity.record("coordinator", "approve", f"interaction {interaction_id}: chat={chat}, voice={voice}")
        if self.bot:
            if chat:
                await self._bot_chat(chat_text(it.answer, it.sources or []), interaction_id)
            if voice and not self.muted_by_host:
                await self._say(it.answer, interaction_id)
            elif voice and not chat:
                await self._bot_chat(chat_text(it.answer, it.sources or []), interaction_id)
        return it.to_dict()

    async def _say(self, text: str, interaction_id: int | None = None) -> float:
        if not self.bot or not text.strip() or self.policy == "silent" or self.guests_hold:  # never into the meeting
            return 0.0
        if self.muted_by_host or getattr(self.bot, "muted_by_host", False):
            self.muted_by_host = True
            return 0.0  # the host muted Lumi: it answers in the chat only
        try:
            speech = await self.voice.synthesize(text)
            self._publish("speaking", {"text": speakable(text, self.s.settings.max_spoken_chars),
                                       "duration_s": speech.duration_s})
            if getattr(self.bot, "supports_interaction_ids", False):
                return await self.bot.speak(speech.wav, text=text, interaction_id=interaction_id)  # type: ignore[call-arg]
            return await self.bot.speak(speech.wav)
        except Exception as e:  # noqa: BLE001
            log.warning("speaking failed: %s", e)
            self._publish("error", {"message": f"Text-to-speech failed: {e}"})
            return 0.0

    async def _bot_chat(self, text: str, interaction_id: int | None = None, notice: bool = False) -> bool:
        """Post into the meeting chat. Only the join ``notice`` passes while outside guests hold Lumi back."""
        if not self.bot or self.policy == "silent":  # silent: never into the meeting
            return False
        if not self._listening and text != STOPPED_LINE:
            return False  # after "stop listening" Lumi posts nothing more
        if self.guests_hold and not notice:
            return False
        if getattr(self.bot, "supports_interaction_ids", False):
            return await self.bot.send_chat(text, interaction_id=interaction_id)  # type: ignore[call-arg]
        return await self.bot.send_chat(text)

    def _now_offset(self) -> float:
        return self._samples / SAMPLE_RATE

    # ----------------------------------------------------------------- chat
    def _is_self(self, sender: str) -> bool:
        s = " ".join((sender or "").lower().split())
        b = self.bot_name.lower()
        return s in (b, f"{b} (ai)", f"{b} (guest)", f"{b} (bot)")

    async def _on_chat(self, sender: str, text: str) -> None:
        if not self._listening:
            return
        if self._is_self(sender):
            return  # Lumi's own messages read back from the chat panel: never commands, never new lines
        seg = self.s.db.add_segment(self.id, text=text, speaker=sender or "Participant", source="chat",
                                    offset_s=self._now_offset())
        self._publish("segment", seg.to_dict())
        cmd = parse_chat_command(text, self.bot_name)
        if cmd is not None and (cmd.command == "stop" or (cmd.command == "ask" and is_stop_request(cmd.argument))):
            await self.stop_listening(by=sender or "Participant")  # anyone may; at once
            return
        if not text.lstrip().startswith("/"):
            # slash commands are instructions to Lumi, not part of the discussion: keep them out of
            # the context that notes, docs and whiteboards are drafted from (they stay in the transcript)
            self.agent.memory.add(sender or "Participant", text, source="chat")
            self._spawn(self.memory_agent.remember(sender or "Participant", text, self._now_offset()), "remember")
        if cmd is None:
            self._count_for_notes()
            return
        self.activity.record("intent", "chat_command", f"/{cmd.command} from chat")
        self._spawn(self._run_chat_command(cmd.command, cmd.argument, sender))

    async def _run_chat_command(self, command: str, arg: str, sender: str) -> None:
        await self.run_command(command, arg, asker=sender, channel="chat", broadcast=True)

    # ----------------------------------------------------------------- slash commands
    async def run_command(self, command: str, arg: str, *, asker: str, channel: str,
                          broadcast: bool) -> Answer | None:
        """Run a slash command (:mod:`app.agent.commands`) typed in the call's chat (``channel`` "chat",
        ``broadcast`` True) or in the owner's app (``broadcast``: post the reply in the call too).

        Meeting rules: anyone may stop Lumi; a guest's /summary, /actions, /web, /doc and /board wait for the
        owner's OK; only the owner gets a follow-up email draft (/recap), and Lumi never sends it."""
        typed = f"/{command} {arg}".strip()[:500]
        in_call = channel in ("voice", "chat")
        if command == "stop":
            if in_call:
                await self.stop_listening(by=asker or "Participant")
                return None
            await self.stop_listening(by="you")
            return None
        if not self._listening:
            return None
        if command == "help" or (command == "ask" and not arg):
            text = slash.help_text(self.bot_name, in_call=in_call)
            if in_call:
                if self.policy == "auto":
                    await self._bot_chat(HELP_TEXT.format(name=self.bot_name))
                return None
            return await self._command_reply(typed, text, asker=asker, channel=channel, broadcast=False)
        if command == "screen":
            return await self._screen_request(f"/screen {arg}".strip(), asker=asker, channel=channel,
                                              broadcast=broadcast, language="")
        if command in ("summary", "actions"):
            return await self._notes_command(command, typed, asker=asker, channel=channel, broadcast=broadcast)
        if command == "recap":
            return await self._recap_email_command(typed, asker=asker, channel=channel)
        if command in ("doc", "board"):
            if not arg:
                return await self._usage(command, typed, asker=asker, channel=channel)
            return await self._artifact_request("doc" if command == "doc" else "whiteboard", arg, asker=asker,
                                                channel=channel, broadcast=broadcast)
        if command == "translate":
            return await self._translate_command(arg, typed, asker=asker, channel=channel, broadcast=broadcast)
        if command == "search":
            if not arg:
                return await self._usage(command, typed, asker=asker, channel=channel)
            matches = slash.find_in_transcript(self.s.db.segments(self.id), arg)
            self.activity.record("coordinator", "find", f"/search in this meeting: {len(matches)} match(es)")
            return await self._command_reply(typed, slash.search_reply(matches, arg), asker=asker, channel=channel,
                                             broadcast=broadcast)
        if command in ("ask", "web"):
            if not arg:
                return await self._usage(command, typed, asker=asker, channel=channel)
            if in_call:
                return await self.handle_request(arg, asker=asker, channel=channel, force_search=command == "web",
                                                 reply_by_voice=False)
            return await self.handle_request(arg, asker=asker, channel=channel, force_search=command == "web",
                                             broadcast=broadcast, reply_by_voice=broadcast and self.meeting.voice_replies,
                                             explicit=True)
        return None

    async def _command_reply(self, question: str, text: str, *, asker: str, channel: str, broadcast: bool,
                             action: str = "answer") -> Answer:
        """Store a command's reply; in the call (``broadcast``) it is posted under the policy and guest mode."""
        if broadcast:
            explicit = channel in OWNER_CHANNELS  # the owner asked from their app to post it
            delivery = self._delivery(True, explicit)
            it = self._store_answer(question, text, [], asker=asker, channel=channel, suggested=delivery == "suggest")
            if delivery == "post" and self.bot:
                await self._bot_chat(text, it.id)
        else:
            it = self._store_answer(question, text, [], asker=asker, channel=channel)
        self.intent.answered()
        return Answer(text, speakable(text, self.s.settings.max_spoken_chars), action=action,
                      interaction_id=it.id, status=it.status)

    async def _usage(self, command: str, question: str, *, asker: str, channel: str) -> Answer | None:
        c = slash.BY_NAME[command]
        line = f"Type /{c.name} {c.usage}".rstrip() + f": {c.description[0].lower()}{c.description[1:]}."
        if channel in ("voice", "chat"):
            if self.policy == "auto":
                await self._bot_chat(line)
            return None
        return await self._command_reply(question, line, asker=asker, channel=channel, broadcast=False)

    async def _notes_command(self, command: str, question: str, *, asker: str, channel: str,
                             broadcast: bool) -> Answer:
        """/summary: the notes so far; /actions: the open action items. A guest's request to post them waits
        for the owner's OK (``share_recap``), like a recap."""
        if broadcast and not await self._guest_action_allowed("share_recap", question, asker=asker, channel=channel):
            return await self._declined_action("share_recap", question, asker=asker, channel=channel)
        if command == "summary":
            text = slash.notes_reply(await self.current_notes())
        else:
            if self.agent.memory.lines:
                await self._refresh_action_items()
            self.refresh_meeting()
            text = slash.actions_reply(list(self.meeting.action_items or []))
        self.activity.record("summary", command, f"/{command} for {asker or channel}")
        return await self._command_reply(question, text, asker=asker, channel=channel, broadcast=broadcast,
                                         action="summarize")

    async def _recap_email_command(self, question: str, *, asker: str, channel: str) -> Answer | None:
        """/recap: draft the follow-up email into the owner's app. Nothing is sent; a guest can't ask for it."""
        from .recap_email import recap_email
        o = self.owner
        who = (o.first_name or o.name) if o else "the owner"
        if channel in ("voice", "chat") and self.is_owner(asker, channel) is False:
            line = f"Only {who} can ask me to draft the follow-up email."
            if self.policy == "auto":
                await self._bot_chat(line)
            self.activity.record("coordinator", "recap_email", f"declined for guest {asker}", status="skipped")
            return None
        await self.current_notes()
        if self.agent.memory.lines:
            await self._refresh_action_items()
        self.refresh_meeting()
        attendees = [g for g in (self.meeting.guests or []) if "@" in str(g)]
        draft = recap_email(self.meeting, attendees, owner_email=o.email if o else "", owner_name=o.name if o else "")
        to = ", ".join(draft["to"]) or "(add the recipients)"
        text = f"Follow-up email draft. Check it, then send it from your own mail.\n\nTo: {to}\n" \
               f"Subject: {draft['subject']}\n\n{draft['body']}"
        it = self.s.db.add_interaction(self.id, channel=channel, asked_by=(asker or "Dashboard")[:120],
                                       question=question, answer=text, sources=[], status="answered")
        self._publish("interaction", it.to_dict())  # the owner's apps only: never posted, never sent
        self.activity.record("summary", "recap_email", f"follow-up email drafted for {who}; not sent")
        if channel in ("voice", "chat") and self.policy == "auto":
            await self._bot_chat(f"I drafted the follow-up email for {who} to check in Lumi. Nothing was sent.")
        self.intent.answered()
        return Answer(text, "I drafted the follow-up email. Nothing was sent.", action="summarize",
                      interaction_id=it.id, status=it.status)

    async def _translate_command(self, arg: str, question: str, *, asker: str, channel: str,
                                 broadcast: bool) -> Answer | None:
        """/translate <language> [text]: the text, or without one the last few minutes of the meeting."""
        target, text = slash.split_translate(arg)
        if not target:
            return await self._usage("translate", question, asker=asker, channel=channel)
        what = "that"
        if not text:
            text = slash.recent_text(self.agent.memory.lines)
            what = f"the last {slash.RECENT_MINUTES} minutes"
        if not text:
            return await self._command_reply(question, "Nothing has been said yet to translate.", asker=asker,
                                             channel=channel, broadcast=broadcast)
        async with self.s.llm_slots:
            out = await self.agent.translate(text, target)
        self.activity.record("coordinator", "translate", f"{what} into {language_name(target)} for {asker or channel}")
        return await self._command_reply(question, f"({language_name(target)}) {out}", asker=asker, channel=channel,
                                         broadcast=broadcast, action="translate")

    # ----------------------------------------------------------------- v4: stop listening
    @property
    def is_listening(self) -> bool:
        return self._listening

    async def stop_listening(self, by: str = "Participant") -> None:
        """"Lumi, stop listening" / "/stop" from anyone: stop transcribing at once, drop queued audio, say so
        (unless the meeting's rules forbid posting) and leave the call (bot) or stop capture (local)."""
        if not self._listening:
            return
        self._listening = False
        dropped = 0
        for q in (self._audio_q, self._utt_q):
            sentinel = False
            while True:
                try:
                    item = q.get_nowait()
                except asyncio.QueueEmpty:
                    break
                if item is None:
                    sentinel = True  # a shutdown already began: keep its end marker
                else:
                    dropped += 1
            if sentinel:
                q.put_nowait(None)
        by = " ".join(str(by or "Participant").split())[:120] or "Participant"
        self.activity.record("coordinator", "stop_listening", f"{by} asked Lumi to stop listening; "
                                                              f"dropped {dropped} queued audio item(s)")
        self._publish("stopped_listening", {"by": by})
        if self.bot is not None:
            try:  # silent policy / outside guests (notes only): nothing is posted, the stop still happens
                await asyncio.wait_for(self._bot_chat(STOPPED_LINE), timeout=10)
            except Exception as e:  # noqa: BLE001
                log.info("could not post the stop line: %s", e)
        self.approvals.cancel_all()
        if not self._stop_reason:
            self._stop_reason = f"Stopped listening (asked by {by})"
        self._stop.set()

    # ----------------------------------------------------------------- v4: screen descriptions
    def set_screen_image(self, image: bytes, mime: str = "image/png") -> None:
        """A picture of the shared screen from the extension or the desktop app (kept in memory only)."""
        if len(image) > SCREEN_MAX_BYTES:
            raise ValueError("The picture is larger than 5 MB")
        self._screen = (image, mime or "image/png", time.monotonic())
        self._screen_event.set()

    async def _screen_picture(self) -> tuple[bytes, str] | None | str:
        """(picture, mime), or "none" when nothing is shared, or None when Lumi has no way to see it."""
        shot = getattr(self.bot, "screenshot_shared_screen", None) if self.mode == "bot" else None
        if shot is not None:
            try:
                png = await shot()
            except Exception as e:  # noqa: BLE001
                log.info("screenshot failed: %s", e)
                png = None
            return (png, "image/png") if png else "none"
        if self._screen is not None and time.monotonic() - self._screen[2] <= SCREEN_MAX_AGE_S:
            return self._screen[0], self._screen[1]
        bridge = self.bridge
        if bridge is not None and not bridge.ended:  # ask the extension / desktop app for a fresh picture
            self._screen_event.clear()
            bridge._command("capture_screen", {"request_id": f"scr_{int(time.time() * 1000)}"})
            try:
                await asyncio.wait_for(self._screen_event.wait(), timeout=SCREEN_WAIT_S)
            except asyncio.TimeoutError:
                return None
            if self._screen is not None:
                return self._screen[0], self._screen[1]
        return None

    async def describe_screen(self, question: str = "", language: str = "") -> tuple[str, bool]:
        """(text, described): a short description of the shared screen, or a plain reason why not."""
        if not self.s.llm.supports_vision():
            return NO_VISION, False
        got = await self._screen_picture()
        if got == "none":
            return NO_SCREEN, False
        if not got:
            return NO_SCREEN_PICTURE, False
        image, mime = got  # type: ignore[misc]
        q = re.sub(r"^/screen\b", "", question or "", flags=re.I).strip()
        q = "" if is_screen_request(q) and len(q.split()) <= 6 else q
        try:
            async with self.activity.step("context", "screen", f"{len(image) // 1024} KB picture") as step:
                async with self.s.llm_slots:
                    text = await self.agent.describe_screen(image, mime, question=q,
                                                            language=language or self.meeting.language)
                step.detail = f"{len(image) // 1024} KB picture -> {len(text)} chars"
        except VisionUnavailable:
            return NO_VISION, False
        except LLMError as e:
            log.info("screen description failed: %s", e)
            return "Sorry, I couldn't look at the screen just now.", False
        finally:
            self._screen = None  # the picture is never kept
        text, _ = strip_foreign_urls(text, [])
        return text.strip() or "I couldn't make out what's on the screen.", True

    async def _screen_request(self, question: str, *, asker: str, channel: str, broadcast: bool,
                              language: str = "") -> Answer:
        self._publish("thinking", {"question": question, "asker": asker, "channel": channel})
        t0 = time.perf_counter()
        text, described = await self.describe_screen(question, language)
        if described:
            seg = self.s.db.add_segment(self.id, text=text, speaker="Shared screen", source="screen",
                                        offset_s=self._now_offset())
            self._publish("segment", seg.to_dict())
            self._publish("screen_description", {"text": text, "segment_id": seg.id, "asked_by": asker})
            self.agent.memory.add("Shared screen", text, source="screen")
        delivery = self._delivery(broadcast, False) if channel not in OWNER_CHANNELS else "private"
        it = self.s.db.add_interaction(self.id, channel=channel, asked_by=asker[:120], question=question, answer=text,
                                       sources=[], used_search=False, grounded=False,
                                       latency_ms=int((time.perf_counter() - t0) * 1000),
                                       status="suggested" if delivery == "suggest" else "answered")
        if delivery == "suggest":
            self._publish("suggestion", it.to_dict())
        else:
            self._publish("interaction", it.to_dict())
            seg = self.s.db.add_segment(self.id, text=text, speaker=f"{self.bot_name} (AI)", source="assistant",
                                        offset_s=self._now_offset())
            self._publish("segment", seg.to_dict())
        if delivery == "post" and self.bot:
            await self._bot_chat(text, it.id)
            if self._voice_ok(None):
                await self._say(text, it.id)
        self.intent.answered()
        return Answer(text, speakable(text, self.s.settings.max_spoken_chars), action="screen",
                      interaction_id=it.id, status=it.status)

    # ----------------------------------------------------------------- v4: earlier meetings with these people
    def refresh_earlier_meetings(self) -> None:
        """Notes, decisions and open action items from the last meetings sharing a participant."""
        if not self.s.runtime.current().memory.cross_meeting:
            self.agent.memory.earlier = ""
            return
        names = list(self.meeting.participants or [])
        o = self.owner
        exclude = [self.bot_name, *([o.name] if o and o.name else [])]
        key = frozenset(" ".join(n.lower().split()) for n in names)
        if key == self._earlier_key:
            return
        self._earlier_key = key
        try:
            text, ids = earlier_context(self.s.db, self.id, names, exclude)
        except Exception as e:  # noqa: BLE001 - memory is a bonus, never a failure
            log.info("earlier meetings lookup failed: %s", e)
            return
        self.agent.memory.earlier = text
        if ids != self._earlier_ids:
            self._earlier_ids = ids
            if ids:
                self.activity.record("memory", "earlier_meetings", f"added notes from {len(ids)} earlier meeting(s) "
                                                                   "with these people")

    # ----------------------------------------------------------------- dashboard / extension
    async def ask_from_dashboard(self, question: str, broadcast: bool) -> Answer | None:
        cmd = parse_chat_command(question, self.bot_name) if question.lstrip().startswith("/") else None
        if cmd is not None:
            return await self.run_command(cmd.command, cmd.argument, asker="Dashboard", channel="dashboard",
                                          broadcast=broadcast)
        return await self.handle_request(question, asker="Dashboard", channel="dashboard", broadcast=broadcast,
                                         reply_by_voice=broadcast and self.meeting.voice_replies, explicit=True)

    async def ask_from_extension(self, question: str, broadcast: bool = False) -> Answer | None:
        return await self.handle_request(question, asker="Extension", channel="extension", broadcast=broadcast)

    def set_participants(self, names: list[str]) -> list[str]:
        clean: list[str] = []
        for n in names[:MAX_PARTICIPANTS]:
            n = " ".join(str(n).split())[:120]
            if n and n not in clean:
                clean.append(n)
        guests = self._guests_for(clean)
        if clean != list(self.meeting.participants or []) or guests != list(self.meeting.guests or []):
            had_guests = bool(self.meeting.guests)
            m = self.s.db.update_meeting(self.id, participants=clean, guests=guests)
            if m is not None:
                self.meeting = m
                self._publish("status", self.meeting_dict(m))
            if guests and not had_guests:
                self._apply_guest_mode()
            self.refresh_earlier_meetings()
        self._note_new_people(clean)
        return clean

    # ----------------------------------------------------------------- v5: notice for people who join late
    def _note_new_people(self, names: list[str]) -> None:
        """Anyone who joins after the join notice gets a short notice of their own (see LATE_NOTICE)."""
        o = self.owner
        skip = {" ".join(x.lower().split()) for x in ([o.name] if o and o.name else [])}
        fresh = []
        for n in names:
            key = " ".join(n.lower().split())
            if key in self._known_people:
                continue
            self._known_people.add(key)
            if not self._is_self(n) and key not in skip and key not in ("you", "you (presenting)"):
                fresh.append(n)
        if not fresh or self._greeted_at is None or self._stop.is_set() or not self._listening:
            return
        if time.monotonic() - self._greeted_at < LATE_NOTICE_GRACE_S or not self._should_greet():
            return
        self._late_pending.extend(n for n in fresh if n not in self._late_pending)
        if self._late_task is None or self._late_task.done():
            self._late_task = self._spawn(self._late_notice(), "late-notice")

    def late_notice_text(self, names: list[str]) -> str:
        o = self.owner
        owner = (o.name or o.email) if o is not None else ""
        shown = names[:LATE_NOTICE_MAX_NAMES]
        who = ", ".join(shown[:-1]) + f" and {shown[-1]}" if len(shown) > 1 else shown[0]
        if len(names) > len(shown):
            who = ", ".join(shown) + " and everyone who just joined"
        text = LATE_NOTICE.format(names=who, name=self.bot_name, for_owner=f" for {owner}" if owner else "")
        if speaks_hindi(self.meeting.language):
            text += "\n" + LATE_NOTICE_HI.format(name=self.bot_name)
        return text

    async def _late_notice(self) -> None:
        await asyncio.sleep(LATE_NOTICE_BATCH_S)
        wait = self._last_late_notice + LATE_NOTICE_GAP_S - time.monotonic()
        if self._last_late_notice and wait > 0:
            await asyncio.sleep(wait)
        names, self._late_pending = self._late_pending, []
        if not names or self._stop.is_set() or not self._listening:
            return
        self._last_late_notice = time.monotonic()
        if await self._bot_chat(self.late_notice_text(names), notice=True):
            self.activity.record("coordinator", "late_notice", f"told {len(names)} person(s) who joined late "
                                                               "that Lumi is taking notes")

    def _guests_for(self, participants: list[str]) -> list[str]:
        team = self.s.runtime.current().guests.team_names
        out = list(self._calendar_guests)
        for g in guest_names(participants, team, self.bot_name):
            if g not in out:
                out.append(g)
        return out

    def _apply_guest_mode(self) -> None:
        if not self.meeting.guests:
            return
        mode = self.meeting.guest_mode or "notes_only"
        if mode == "stay_out" and not self._stop.is_set():
            self.activity.record("coordinator", "guests", f"{GUEST_LEFT}: leaving the meeting")
            self._stop_reason = GUEST_LEFT
            self._stop.set()
        elif mode == "notes_only":
            self.activity.record("coordinator", "guests", "outside guests present: only taking notes; "
                                                          "answers go to the owner's apps")

    def clear_memory(self) -> None:
        self.agent.memory.notes = ""
        self.agent.memory.qa.clear()
        if self.semantic is not None:
            self.semantic.reset()

    async def diagnostics(self) -> dict[str, Any]:
        info: dict[str, Any] = {"audio_seconds": round(self._samples / SAMPLE_RATE, 1), "dropped_chunks": self.dropped_chunks,
                                "queue": self._audio_q.qsize(), "mode": self.mode, "policy": self.policy,
                                "vad_engine": self.segmenter.engine,
                                "semantic_memory": {"passages": self.semantic.stored if self.semantic else 0,
                                                    "available": bool(self.semantic and self.semantic.available)}}
        if self.bot:
            info["bot"] = await self.bot.diagnostics()
        return info

    # ----------------------------------------------------------------- test meetings
    async def simulate(self, *, say: str = "", chat: str = "", sender: str = "Alex") -> dict[str, Any]:
        """Drive the bundled mock meeting: make a fake participant speak or chat."""
        if not self.meeting.platform.startswith("mock") or self.bot is None or self.mode != "bot":
            raise ValueError("Simulation is only available in test meetings")
        page = getattr(self.bot, "page", None)
        if page is None:
            raise ValueError("The test meeting is not open yet")
        result: dict[str, Any] = {}
        if chat:
            await page.evaluate("([s, t]) => window.mock.postChat(s, t)", [sender, chat])
            result["chat"] = True
        if say:
            from ..speech.stt import FakeSTT
            if isinstance(self.s.stt, FakeSTT):
                self.s.stt.push(say)  # model-free demo mode: the "transcript" is the text itself
            speech = await self.s.tts.synthesize(say)
            result["said_seconds"] = await page.evaluate("b => window.mock.say(b)", base64.b64encode(speech.wav).decode())
        return result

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
"""
from __future__ import annotations

import asyncio
import base64
import logging
import time
from datetime import datetime, timezone
from typing import Any, Callable

import numpy as np

from ..agent.activity import ActivityLog
from ..agent.action_items import from_summary
from ..agent.agent import Answer, MeetingAgent, chat_text
from ..agent.memory import MeetingMemory
from ..agent.prompts import language_name
from ..agent.semantic import SemanticMemory
from ..agent.specialists import IntentAgent, ListeningAgent, MemoryAgent, TranscriptionAgent, VoiceAgent
from ..agent.wake import parse_chat_command
from ..db import Interaction
from ..meetings import BotCallbacks, JoinError, MeetingBot, build_bot
from ..meetings.extension import ExtensionBridge
from ..speech.audio import SAMPLE_RATE
from ..speech.tts import speakable
from ..speech.vad import build_segmenter
from . import workspace
from .approvals import GRANTING, ToolApprovals
from .container import Services
from .guests import guest_names

log = logging.getLogger(__name__)

BotFactory = Callable[[str, str, str, BotCallbacks], MeetingBot]

HELP_TEXT = (
    "Hi, I'm {name}, an AI assistant. I'm keeping a transcript and notes of this call; no audio is saved. "
    "To ask me something, say \"{name}, ...\" or type @{name} in chat. Commands:\n"
    "@{name} <question> | /recap | /doc <request> | /board <request> | /search <query> | "
    "/translate <language> <text> | /help"
)
APPROVAL_LINE = "I'd need to search the web for that. Waiting for an OK."
ARTIFACT_LINE = "I started \"{title}\". It's on this meeting's page in Lumi."
GUEST_LEFT = "An outside guest joined"
OWNER_CHANNELS = ("dashboard", "extension")  # typed by the owner in their own app: counts as approval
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
        self._bot_factory = bot_factory or (lambda platform, url, name, cb: build_bot(platform, url, name, cb, cfg))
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
            self._publish("status", m.to_dict())

    def _record_search(self, query: str, cached: bool, latency_ms: int, sources: list[dict[str, Any]]) -> None:
        self.s.db.add_search(meeting_id=self.id, query=query[:2000], cached=cached, latency_ms=latency_ms, results=sources)

    def _make_bot(self, callbacks: BotCallbacks) -> MeetingBot:
        m = self.meeting
        if self.mode in ("extension", "local"):
            return ExtensionBridge(m.platform, m.url, m.bot_name, callbacks, meeting_id=self.id,
                                   idle_timeout_s=self.s.settings.extension_idle_timeout_s)
        return self._bot_factory(m.platform, m.url, m.bot_name, callbacks)

    # ----------------------------------------------------------------- lifecycle
    async def run(self) -> None:
        m = self.meeting
        callbacks = BotCallbacks(on_audio=self._on_audio, on_chat=self._on_chat, on_status=self._on_bot_status)
        try:
            self.bot = self._make_bot(callbacks)
        except Exception as e:  # noqa: BLE001
            await self._set_status("failed", str(e), ended_at=datetime.now(timezone.utc))
            return
        workers = [self._spawn(self._vad_worker(), "vad"), self._spawn(self._stt_worker(), "stt")]
        try:
            await self.bot.start()
        except JoinError as e:
            await self._set_status("failed", str(e), ended_at=datetime.now(timezone.utc))
            await self._shutdown_workers(workers)
            return
        except asyncio.CancelledError:
            await self._shutdown_workers(workers)
            raise
        detail = {"extension": "Listening through the browser extension",
                  "local": "Listening on this computer"}.get(self.mode, "Listening")
        await self._set_status("in_meeting", detail, started_at=m.started_at or datetime.now(timezone.utc))
        self.activity.record("coordinator", "start", f"{self.mode} session, policy {self.policy}, "
                                                     f"{self.segmenter.engine} VAD")
        self._started = time.monotonic()
        if self._should_greet():
            self._spawn(self._bot_chat(HELP_TEXT.format(name=self.bot_name), notice=True), "hello")
        self._apply_guest_mode()
        ended = asyncio.create_task(self.bot.wait_until_ended())
        stop = asyncio.create_task(self._stop.wait())
        done, _ = await asyncio.wait({ended, stop}, return_when=asyncio.FIRST_COMPLETED)
        if stop in done:
            await self.bot.leave()
            reason = await ended
        else:
            stop.cancel()
            reason = ended.result()
        reason = self._stop_reason or reason
        self.approvals.cancel_all()
        await self._set_status("ending", reason or "Meeting ended")
        await self._shutdown_workers(workers)
        await self.finalize(reason or "Meeting ended")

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
                summary = await self.agent.summarize_meeting("\n".join(lines), self.meeting.language or self.summary_language)
            self._publish("summary", summary)
        except Exception as e:  # noqa: BLE001
            log.warning("summary failed: %s", e)
            summary = {"title": "Summary unavailable", "overview": f"The summary could not be generated: {e}",
                       "key_points": [], "decisions": [], "action_items": [], "open_questions": [], "topics": []}
        self.activity.record("coordinator", "end", reason[:200])
        workspace.merge_lumi_items(self.s, self.id, from_summary(summary), self._removed_items)
        if self.agent.memory.notes:
            workspace.save_lumi_notes(self.s, self.id, self.agent.memory.notes)
        await self._set_status("ended", reason, ended_at=datetime.now(timezone.utc), summary=summary)

    async def _on_bot_status(self, status: str, detail: str) -> None:
        if status != "in_meeting":  # in_meeting is set by run() with started_at
            await self._set_status(status, detail)

    # ----------------------------------------------------------------- audio
    def _on_audio(self, audio: np.ndarray) -> None:
        try:
            self._audio_q.put_nowait(audio)
        except asyncio.QueueFull:
            self.dropped_chunks += 1

    async def _vad_worker(self) -> None:
        while True:
            chunk = await self._audio_q.get()
            if chunk is None:
                last = self.listening.flush()
                if last is not None:
                    await self._utt_q.put(last)
                await self._utt_q.put(None)
                return
            self._samples += chunk.size
            for utt in await self.listening.feed(chunk):
                try:
                    self._utt_q.put_nowait(utt)
                except asyncio.QueueFull:
                    log.warning("meeting %s: transcription is falling behind, dropping audio", self.id)

    async def _stt_worker(self) -> None:
        while True:
            utt = await self._utt_q.get()
            if utt is None:
                return
            try:
                tr = await self.transcription.transcribe(utt.audio, language=self.meeting.language or None,
                                                         hotwords=self.bot_name)
            except Exception as e:  # noqa: BLE001
                log.warning("transcription failed: %s", e)
                self._publish("error", {"message": f"Transcription failed: {e}"})
                continue
            if tr.text:
                await self.on_transcript(tr.text, tr.language, utt.start_s, utt.duration_s)

    # ----------------------------------------------------------------- transcript and addressing
    async def on_transcript(self, text: str, language: str = "", start_s: float = 0.0, duration_s: float = 0.0,
                            speaker: str = "Participant") -> None:
        seg = self.s.db.add_segment(self.id, text=text, language=language, offset_s=start_s, duration_s=duration_s,
                                    speaker=speaker, source="audio")
        self._publish("segment", seg.to_dict())
        self.agent.memory.add(speaker, text)
        self._spawn(self.memory_agent.remember(speaker, text, start_s), "remember")
        self._after_line(seg.id, text, language)

        intent = self.intent.on_utterance(text)
        if intent.action == "answer":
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
        if channel in ("voice", "chat") and self.intent.is_duplicate(question):
            return None
        kind = IntentAgent.request_kind(question) if channel in ("voice", "chat", "extension") else None
        if kind == "recap":
            return await self._recap_request(question, asker=asker, channel=channel, broadcast=broadcast)
        if kind in ("doc", "whiteboard"):
            return await self._artifact_request(kind, question, asker=asker, channel=channel, broadcast=broadcast)
        async with self._answer_lock:
            delivery = self._delivery(broadcast, explicit)
            speak_it = delivery == "post" and (self.meeting.voice_replies if reply_by_voice is None else reply_by_voice)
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
                    return await self._search_permission(question, query, asker=asker, channel=channel)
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
                if self.meeting.chat_replies or channel == "chat":
                    await self._bot_chat(ans.chat_text(), ans_id)
                if speak_it:
                    await self._say(ans.spoken, ans_id)
            self.intent.answered()
            ans.interaction_id = ans_id
            ans.status = it.status
            return ans

    # ----------------------------------------------------------------- tool approvals
    async def _search_permission(self, question: str, query: str, *, asker: str, channel: str) -> str:
        """allow | deny | never: may Lumi search the web for this question?"""
        tools = self.s.runtime.current().tools
        if tools.web_search == "never":
            return "never"
        if tools.web_search == "allow" or channel in OWNER_CHANNELS:
            return "allow"
        self.refresh_meeting()
        if (self.meeting.tool_grants or {}).get("web_search") in GRANTING:
            return "allow"
        a = self.approvals.open(tool="web_search", question=question, query=query, asker=asker, channel=channel,
                                timeout_s=tools.approval_timeout_s)
        self.activity.record("coordinator", "tool_approval", f"asked the owner to allow a web search: {query[:100]}")
        if self.policy == "auto" and self.meeting.chat_replies and self.bot:
            self._spawn(self._bot_chat(APPROVAL_LINE), "approval-line")
        decision = await self.approvals.wait(a)
        self.activity.record("coordinator", "tool_approval", f"web search: {decision}",
                             status="ok" if decision in ("once", "meeting", "always") else "skipped")
        return "allow" if decision in ("once", "meeting", "always") else "deny"

    def decide_tool(self, approval_id: str, decision: str) -> dict[str, Any]:
        """The owner's answer to a tool approval. Raises KeyError or ApprovalError."""
        a = self.approvals.decide(approval_id, decision)
        grants = dict(self.meeting.tool_grants or {})
        grants[a.tool] = decision
        m = self.s.db.update_meeting(self.id, tool_grants=grants)
        if m is not None:
            self.meeting = m
            self._publish("status", m.to_dict())
        if decision == "always":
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

    async def _recap_request(self, question: str, *, asker: str, channel: str, broadcast: bool) -> Answer:
        text, _posted, it = await self.share_recap(post=broadcast, asker=asker, channel=channel, explicit=False,
                                                   question=question)
        if it is None:  # a private request (extension): store the answer for the owner's apps
            it = self._store_answer(question, text, [], asker=asker, channel=channel)
        self.intent.answered()
        return Answer(text, speakable(text, self.s.settings.max_spoken_chars), action="summarize",
                      interaction_id=it.id, status=it.status)

    async def _artifact_request(self, kind: str, request: str, *, asker: str, channel: str, broadcast: bool) -> Answer:
        art = self.s.artifacts.create(self.id, kind, request, requested_by=asker,
                                      context=self.agent.memory.context(self.s.settings.llm_context_chars // 2),
                                      language=self.meeting.language, bot_name=self.bot_name)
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
            if voice:
                await self._say(it.answer, interaction_id)
        return it.to_dict()

    async def _say(self, text: str, interaction_id: int | None = None) -> float:
        if not self.bot or not text.strip() or self.policy == "silent" or self.guests_hold:  # never into the meeting
            return 0.0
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
        if self.guests_hold and not notice:
            return False
        if getattr(self.bot, "supports_interaction_ids", False):
            return await self.bot.send_chat(text, interaction_id=interaction_id)  # type: ignore[call-arg]
        return await self.bot.send_chat(text)

    def _now_offset(self) -> float:
        return self._samples / SAMPLE_RATE

    # ----------------------------------------------------------------- chat
    async def _on_chat(self, sender: str, text: str) -> None:
        seg = self.s.db.add_segment(self.id, text=text, speaker=sender or "Participant", source="chat",
                                    offset_s=self._now_offset())
        self._publish("segment", seg.to_dict())
        cmd = parse_chat_command(text, self.bot_name)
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
        if command == "help" or (command == "ask" and not arg):
            if self.policy == "auto":
                await self._bot_chat(HELP_TEXT.format(name=self.bot_name))
        elif command == "summary":
            await self.share_recap(post=True, asker=sender, channel="chat", explicit=False, question="/recap")
        elif command in ("doc", "board"):
            if not arg:
                if self.policy == "auto":
                    await self._bot_chat(f"Usage: /{command} <what to {'write' if command == 'doc' else 'put on the board'}>")
                return
            await self._artifact_request("doc" if command == "doc" else "whiteboard", arg, asker=sender, channel="chat",
                                         broadcast=True)
        elif command == "translate":
            parts = arg.split(None, 1)
            if not parts:
                if self.policy == "auto":
                    await self._bot_chat("Usage: /translate <language> <text>")
                return
            target = parts[0]
            text = parts[1] if len(parts) > 1 else (self.agent.memory.lines[-2].text if len(self.agent.memory.lines) > 1 else "")
            async with self.s.llm_slots:
                out = await self.agent.translate(text, target)
            await self._deliver_text(f"/translate {arg}"[:500], f"({language_name(target)}) {out}", asker=sender)
        elif command in ("ask", "search"):
            await self.handle_request(arg, asker=sender, channel="chat", force_search=command == "search",
                                      reply_by_voice=False)

    # ----------------------------------------------------------------- dashboard / extension
    async def ask_from_dashboard(self, question: str, broadcast: bool) -> Answer | None:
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
                self._publish("status", m.to_dict())
            if guests and not had_guests:
                self._apply_guest_mode()
        return clean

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

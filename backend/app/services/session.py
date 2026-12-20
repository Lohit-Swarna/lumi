"""One live meeting: bot + audio pipeline + agent + persistence."""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone
from typing import Any, Callable

import numpy as np

from ..agent.agent import Answer, MeetingAgent
from ..agent.memory import MeetingMemory
from ..agent.wake import AddressDetector, looks_like_question, parse_chat_command
from ..agent.prompts import language_name
from ..meetings import BotCallbacks, JoinError, MeetingBot, build_bot
from ..speech.audio import SAMPLE_RATE
from ..speech.tts import speakable
from ..speech.vad import Segmenter, Utterance
from .container import Services

log = logging.getLogger(__name__)

BotFactory = Callable[[str, str, str, BotCallbacks], MeetingBot]

HELP_TEXT = (
    "Hi, I'm {name}, an open-source AI assistant. Say \"Hey {name}\" followed by your question, or type in chat:\n"
    "@{name} <question> | /search <query> | /summary | /translate <language> <text> | /help"
)
ACTIVE = {"pending", "launching", "joining", "waiting_admission", "in_meeting", "ending"}


class MeetingSession:
    def __init__(self, meeting_id: str, services: Services, bot_factory: BotFactory | None = None):
        self.id = meeting_id
        self.s = services
        cfg = services.settings
        m = services.db.get_meeting(meeting_id)
        assert m is not None
        self.meeting = m
        self.bot_name = m.bot_name
        self.agent = MeetingAgent(services.llm, services.search, services.reader, name=m.bot_name,
                                  memory=MeetingMemory(cfg.llm_context_chars), search_results=cfg.search_results,
                                  pages_to_read=cfg.pages_to_read, max_spoken_chars=cfg.max_spoken_chars,
                                  context_chars=cfg.llm_context_chars)
        self.detector = AddressDetector(m.bot_name)
        self.segmenter = Segmenter(cfg.vad_threshold_db, cfg.vad_min_speech_ms, cfg.vad_silence_ms, cfg.vad_max_segment_s)
        self._bot_factory = bot_factory or (lambda platform, url, name, cb: build_bot(platform, url, name, cb, cfg))
        self.bot: MeetingBot | None = None
        self._audio_q: asyncio.Queue[np.ndarray | None] = asyncio.Queue(maxsize=400)
        self._utt_q: asyncio.Queue[Utterance | None] = asyncio.Queue(maxsize=50)
        self._tasks: set[asyncio.Task] = set()
        self._answer_lock = asyncio.Lock()
        self._stop = asyncio.Event()
        self._samples = 0
        self._awaiting_question_until = 0.0
        self._followup_until = 0.0
        self._started = time.monotonic()
        self._segments_since_notes = 0
        self.dropped_chunks = 0

    # ----------------------------------------------------------------- helpers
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
            log.exception("meeting %s task failed", self.id, exc_info=t.exception())

    async def _set_status(self, status: str, detail: str = "", **extra: Any) -> None:
        m = self.s.db.update_meeting(self.id, status=status, status_detail=detail, **extra)
        if m is not None:
            self.meeting = m
            self._publish("status", m.to_dict())

    # ----------------------------------------------------------------- lifecycle
    async def run(self) -> None:
        m = self.meeting
        callbacks = BotCallbacks(on_audio=self._on_audio, on_chat=self._on_chat, on_status=self._on_bot_status)
        try:
            self.bot = self._bot_factory(m.platform, m.url, m.bot_name, callbacks)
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
        await self._set_status("in_meeting", "Listening", started_at=datetime.now(timezone.utc))
        self._started = time.monotonic()
        if m.chat_replies:
            self._spawn(self.bot.send_chat(HELP_TEXT.format(name=self.bot_name)), "hello")
        ended = asyncio.create_task(self.bot.wait_until_ended())
        stop = asyncio.create_task(self._stop.wait())
        done, _ = await asyncio.wait({ended, stop}, return_when=asyncio.FIRST_COMPLETED)
        if stop in done:
            await self.bot.leave()
            reason = await ended
        else:
            stop.cancel()
            reason = ended.result()
        await self._set_status("ending", reason or "Meeting ended")
        await self._shutdown_workers(workers)
        await self.finalize(reason or "Meeting ended")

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

    async def stop(self) -> None:
        self._stop.set()

    async def finalize(self, reason: str) -> None:
        segs = self.s.db.segments(self.id)
        lines = [f"{s.speaker}: {s.text}" for s in segs if s.source in ("audio", "chat")]
        for it in self.s.db.interactions(self.id):
            lines.append(f"{self.bot_name} (AI) answered '{it.question}': {it.answer}")
        summary: dict[str, Any] | None = None
        try:
            async with self.s.llm_slots:
                summary = await self.agent.summarize_meeting("\n".join(lines), self.meeting.language)
            self._publish("summary", summary)
        except Exception as e:  # noqa: BLE001
            log.warning("summary failed: %s", e)
            summary = {"title": "Summary unavailable", "overview": f"The summary could not be generated: {e}",
                       "key_points": [], "decisions": [], "action_items": [], "open_questions": []}
        await self._set_status("ended", reason, ended_at=datetime.now(timezone.utc), summary=summary,
                               running_summary=self.agent.memory.notes)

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
                last = self.segmenter.flush()
                if last is not None:
                    await self._utt_q.put(last)
                await self._utt_q.put(None)
                return
            self._samples += chunk.size
            for utt in self.segmenter.feed(chunk):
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
                async with self.s.stt_slots:
                    tr = await self.s.stt.transcribe(utt.audio, language=self.meeting.language or None, hotwords=self.bot_name)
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
        self._after_line(seg.id, text, language)

        now = time.monotonic()
        addr = self.detector.detect(text)
        if addr.addressed:
            request = addr.request.strip(" ,.?!")
            if len(request.split()) >= 2:
                self._spawn(self.handle_request(addr.request, asker=speaker, channel="voice", language=language))
            else:
                self._awaiting_question_until = now + self.s.settings.followup_window_s
                self._spawn(self._acknowledge())
        elif now < self._awaiting_question_until:
            self._awaiting_question_until = 0
            self._spawn(self.handle_request(text, asker=speaker, channel="voice", language=language))
        elif now < self._followup_until and looks_like_question(text):
            self._followup_until = 0
            self._spawn(self.handle_request(text, asker=speaker, channel="voice", language=language))

    def _after_line(self, seg_id: int, text: str, language: str) -> None:
        if self.meeting.translate_to and (language or "")[:2] != self.meeting.translate_to[:2]:
            self._spawn(self._translate_segment(seg_id, text))
        self._segments_since_notes += 1
        if self._segments_since_notes >= self.s.settings.summary_refresh_segments:
            self._segments_since_notes = 0
            self._spawn(self._refresh_notes())

    async def _acknowledge(self) -> None:
        if self.meeting.voice_replies and self.bot:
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
        if self.meeting.post_translations and self.bot:
            await self.bot.send_chat(f"[{self.meeting.translate_to}] {tr}")

    async def _refresh_notes(self) -> None:
        try:
            async with self.s.llm_slots:
                notes = await self.agent.update_notes()
            self.s.db.update_meeting(self.id, running_summary=notes)
            self._publish("notes", {"notes": notes})
        except Exception as e:  # noqa: BLE001
            log.info("note refresh failed: %s", e)

    # ----------------------------------------------------------------- answering
    async def handle_request(self, question: str, *, asker: str = "Participant", channel: str = "voice",
                             language: str = "", force_search: bool = False, broadcast: bool = True,
                             reply_by_voice: bool | None = None) -> Answer:
        async with self._answer_lock:
            self._publish("thinking", {"question": question, "asker": asker, "channel": channel})
            spoke_filler = False

            async def progress(stage: str) -> None:
                nonlocal spoke_filler
                self._publish("progress", {"question": question, "stage": stage})
                if speak_it and not spoke_filler and self.bot:
                    spoke_filler = True
                    self._spawn(self._say("Let me look that up."))

            speak_it = broadcast and (self.meeting.voice_replies if reply_by_voice is None else reply_by_voice)
            async with self.s.llm_slots:
                ans = await self.agent.answer(question, asker=asker, language=language, force_search=force_search,
                                              progress=progress)
            it = self.s.db.add_interaction(self.id, channel=channel, asked_by=asker, question=question, answer=ans.text,
                                           sources=ans.sources, used_search=ans.used_search, latency_ms=ans.latency_ms)
            self._publish("interaction", it.to_dict())
            seg = self.s.db.add_segment(self.id, text=ans.text, speaker=f"{self.bot_name} (AI)", source="assistant",
                                        offset_s=self._now_offset())
            self._publish("segment", seg.to_dict())
            if broadcast and self.bot:
                if self.meeting.chat_replies or channel == "chat":
                    await self.bot.send_chat(ans.chat_text())
                if speak_it:
                    await self._say(ans.spoken)
            self._followup_until = time.monotonic() + self.s.settings.followup_window_s
            return ans

    async def _say(self, text: str) -> float:
        if not self.bot or not text.strip():
            return 0.0
        try:
            speech = await self.s.tts.synthesize(speakable(text, self.s.settings.max_spoken_chars))
            self._publish("speaking", {"text": text, "duration_s": speech.duration_s})
            return await self.bot.speak(speech.wav)
        except Exception as e:  # noqa: BLE001
            log.warning("speaking failed: %s", e)
            self._publish("error", {"message": f"Text-to-speech failed: {e}"})
            return 0.0

    def _now_offset(self) -> float:
        return self._samples / SAMPLE_RATE

    # ----------------------------------------------------------------- chat
    async def _on_chat(self, sender: str, text: str) -> None:
        seg = self.s.db.add_segment(self.id, text=text, speaker=sender or "Participant", source="chat",
                                    offset_s=self._now_offset())
        self._publish("segment", seg.to_dict())
        self.agent.memory.add(sender or "Participant", text, source="chat")
        cmd = parse_chat_command(text, self.bot_name)
        if cmd is None:
            return
        self._spawn(self._run_chat_command(cmd.command, cmd.argument, sender))

    async def _run_chat_command(self, command: str, arg: str, sender: str) -> None:
        assert self.bot is not None
        if command == "help" or (command == "ask" and not arg):
            await self.bot.send_chat(HELP_TEXT.format(name=self.bot_name))
        elif command == "summary":
            async with self.s.llm_slots:
                notes = await self.agent.recap()
            await self.bot.send_chat(f"Summary so far:\n{notes}")
        elif command == "translate":
            parts = arg.split(None, 1)
            if not parts:
                await self.bot.send_chat("Usage: /translate <language> <text>")
                return
            target = parts[0]
            text = parts[1] if len(parts) > 1 else (self.agent.memory.lines[-2].text if len(self.agent.memory.lines) > 1 else "")
            async with self.s.llm_slots:
                out = await self.agent.translate(text, target)
            await self.bot.send_chat(f"({language_name(target)}) {out}")
        elif command in ("ask", "search"):
            await self.handle_request(arg, asker=sender, channel="chat", force_search=command == "search",
                                      reply_by_voice=False)

    # ----------------------------------------------------------------- dashboard
    async def ask_from_dashboard(self, question: str, broadcast: bool) -> Answer:
        return await self.handle_request(question, asker="Dashboard", channel="dashboard", broadcast=broadcast,
                                         reply_by_voice=broadcast and self.meeting.voice_replies)

    async def diagnostics(self) -> dict[str, Any]:
        info: dict[str, Any] = {"audio_seconds": round(self._samples / SAMPLE_RATE, 1), "dropped_chunks": self.dropped_chunks,
                                "queue": self._audio_q.qsize()}
        if self.bot:
            info["bot"] = await self.bot.diagnostics()
        return info

    # ----------------------------------------------------------------- test meetings
    async def simulate(self, *, say: str = "", chat: str = "", sender: str = "Alex") -> dict[str, Any]:
        """Drive the bundled mock meeting: make a fake participant speak or chat."""
        if not self.meeting.platform.startswith("mock") or self.bot is None:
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
            import base64
            result["said_seconds"] = await page.evaluate("b => window.mock.say(b)", base64.b64encode(speech.wav).decode())
        return result

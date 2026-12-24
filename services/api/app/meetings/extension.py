"""Mode A: the user's own browser (the Lumi Chrome extension) captures the meeting tab; the Lumi
desktop app's ``listen_local`` sessions (system audio + microphone) use the same bridge.

``ExtensionBridge`` implements the :class:`MeetingBot` interface for a
:class:`~app.services.session.MeetingSession`, so the same VAD/STT/agent pipeline runs whether the
audio comes from a bot's headless browser or from the extension's WebSocket stream.

Commands for the extension (``send_chat``, ``speak``) are queued to every connected socket; if
none is connected (e.g. during a reconnect) a few are kept and delivered to the next socket.
"""
from __future__ import annotations

import asyncio
import base64
import re
import time
from collections import deque
from typing import Any

import numpy as np

from ..speech.audio import pcm16_to_float, read_wav_bytes
from .base import BotCallbacks, MeetingBot

BACKLOG = 20
ECHO_WINDOW_S = 120.0


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


class ExtensionBridge(MeetingBot):
    platform = "extension"
    supports_interaction_ids = True

    def __init__(self, platform: str, url: str, bot_name: str, callbacks: BotCallbacks, *, meeting_id: str = "",
                 idle_timeout_s: float = 600.0, clock=time.monotonic):  # noqa: ANN001
        self.platform = platform
        self.url = url
        self.bot_name = bot_name
        self.cb = callbacks
        self.meeting_id = meeting_id
        self.idle_timeout_s = idle_timeout_s
        self.clock = clock
        self.sockets: set[asyncio.Queue] = set()
        self.backlog: deque[dict[str, Any]] = deque(maxlen=BACKLOG)
        self.last_activity = clock()
        self.audio_bytes = 0
        self.frames = 0
        self.commands_sent = 0
        self._ended = asyncio.Event()
        self._reason = ""
        self._sent_texts: deque[tuple[float, str]] = deque(maxlen=50)
        self.participants: list[str] = []
        # v4: tagged audio ("mic" / "system", see the stream protocol); set by the session. Without it every
        # chunk goes to ``callbacks.on_audio`` as before.
        self.on_source_audio = None
        self.source_frames: dict[str, int] = {}

    # ------------------------------------------------------------------ MeetingBot
    async def start(self) -> None:
        self.last_activity = self.clock()  # nothing to launch: the user is already in the call

    async def wait_until_ended(self) -> str:
        while not self._ended.is_set():
            try:
                await asyncio.wait_for(self._ended.wait(), timeout=min(5.0, max(0.05, self.idle_timeout_s / 4)))
            except asyncio.TimeoutError:
                pass
            if not self._ended.is_set() and self.clock() - self.last_activity > self.idle_timeout_s:
                self.end("The extension stopped sending data")
        return self._reason

    async def send_chat(self, text: str, *, interaction_id: int | None = None) -> bool:
        self._remember_sent(text)
        return self._command("send_chat", {"text": text, "interaction_id": interaction_id})

    async def speak(self, wav: bytes, *, text: str = "", interaction_id: int | None = None) -> float:
        try:
            audio, rate = read_wav_bytes(wav)
            duration = audio.size / rate
        except Exception:  # noqa: BLE001
            duration = 0.0
        self._command("speak", {"wav_b64": base64.b64encode(wav).decode(), "text": text,
                                "interaction_id": interaction_id})
        return duration

    async def leave(self) -> None:
        self.end("Stopped")

    async def diagnostics(self) -> dict:
        return {"mode": "extension", "connected_sockets": len(self.sockets), "audio_seconds": round(self.audio_bytes / 32000, 1),
                "frames": self.frames, "source_frames": dict(self.source_frames), "commands_sent": self.commands_sent, "backlog": len(self.backlog),
                "idle_s": round(self.clock() - self.last_activity, 1)}

    # ------------------------------------------------------------------ socket side
    @property
    def ended(self) -> bool:
        return self._ended.is_set()

    def end(self, reason: str) -> None:
        if not self._ended.is_set():
            self._reason = reason
            self._ended.set()

    def touch(self) -> None:
        self.last_activity = self.clock()

    def attach(self) -> asyncio.Queue:
        """Register a socket's outbound queue; queued commands are delivered to it first."""
        q: asyncio.Queue = asyncio.Queue(maxsize=500)
        while self.backlog:
            q.put_nowait(self.backlog.popleft())
        self.sockets.add(q)
        self.touch()
        return q

    def detach(self, q: asyncio.Queue) -> None:
        self.sockets.discard(q)

    def _command(self, kind: str, data: dict[str, Any]) -> bool:
        msg = {"type": kind, "meeting_id": self.meeting_id, "data": data}
        if not self.sockets:
            self.backlog.append(msg)
            return True
        for q in list(self.sockets):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(msg)
        self.commands_sent += 1
        return True

    def feed_pcm(self, data: bytes, source: str = "") -> None:
        """PCM16 16 kHz mono. ``source``: "" (untagged, as before), "mic" or "system" (v4 tagged frames)."""
        if len(data) % 2:
            data = data[:-1]
        if not data:
            return
        self.audio_bytes += len(data)
        self.frames += 1
        self.touch()
        audio: np.ndarray = pcm16_to_float(data)
        if source and self.on_source_audio is not None:
            self.source_frames[source] = self.source_frames.get(source, 0) + 1
            self.on_source_audio(source, audio)
            return
        result = self.cb.on_audio(audio)
        if asyncio.iscoroutine(result):  # pragma: no cover - sessions use a sync callback
            asyncio.ensure_future(result)

    def _remember_sent(self, text: str) -> None:
        self._sent_texts.append((self.clock(), _norm(text)))

    def chat_sent(self, text: str) -> None:
        self.touch()
        self._remember_sent(text)

    def is_own_message(self, text: str) -> bool:
        """True when a chat line read from the panel is something we (or the extension) posted."""
        now = self.clock()
        t = _norm(text)
        if not t:
            return False
        for at, sent in self._sent_texts:
            if now - at > ECHO_WINDOW_S:
                continue
            if t == sent or (len(t) >= 20 and (sent.startswith(t[:80]) or t.startswith(sent[:80]))):
                return True
        return False

    async def on_chat(self, sender: str, text: str) -> bool:
        self.touch()
        if self.is_own_message(text):
            return False
        result = self.cb.on_chat(sender, text)
        if asyncio.iscoroutine(result):
            await result
        return True

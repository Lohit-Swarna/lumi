"""A MeetingBot that needs no browser, for API and pipeline tests."""
from __future__ import annotations

import asyncio

import numpy as np

from app.meetings.base import BotCallbacks, JoinError, MeetingBot
from app.speech.audio import SAMPLE_RATE


class FakeBot(MeetingBot):
    platform = "fake"
    instances: list["FakeBot"] = []

    def __init__(self, platform: str, url: str, name: str, cb: BotCallbacks, fail: str | None = None):
        self.url, self.name, self.cb, self.fail = url, name, cb, fail
        self.chat: list[str] = []
        self.spoken: list[float] = []
        self.ended = asyncio.Event()
        self.reason = ""
        FakeBot.instances.append(self)

    async def start(self) -> None:
        await self.cb.on_status("joining", "fake join")
        await asyncio.sleep(0.01)
        if self.fail:
            raise JoinError(self.fail)
        await self.cb.on_status("waiting_admission", "fake lobby")

    async def wait_until_ended(self) -> str:
        await self.ended.wait()
        return self.reason

    async def speak(self, wav: bytes) -> float:
        self.spoken.append(len(wav))
        return 0.1

    async def send_chat(self, text: str) -> bool:
        self.chat.append(text)
        return True

    async def leave(self) -> None:
        self.reason = "Left the meeting"
        self.ended.set()

    # --- test helpers
    async def say_something(self, seconds: float = 1.0) -> None:
        """Push a tone surrounded by silence through the audio callback, in 256 ms chunks."""
        t = np.arange(int(seconds * SAMPLE_RATE)) / SAMPLE_RATE
        audio = np.concatenate([np.zeros(SAMPLE_RATE // 2), 0.3 * np.sin(2 * np.pi * 200 * t), np.zeros(SAMPLE_RATE)])
        for i in range(0, audio.size, 4096):
            self.cb.on_audio(audio[i:i + 4096].astype(np.float32))
            await asyncio.sleep(0)

    async def chat_from(self, sender: str, text: str) -> None:
        await self.cb.on_chat(sender, text)


def factory(fail: str | None = None):
    def make(platform, url, name, cb):
        return FakeBot(platform, url, name, cb, fail)
    return make

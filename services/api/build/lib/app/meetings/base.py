"""Common interface for meeting bots."""
from __future__ import annotations

import re
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Awaitable, Callable

import numpy as np

AudioCallback = Callable[[np.ndarray], Awaitable[None] | None]
ChatCallback = Callable[[str, str], Awaitable[None] | None]
StatusCallback = Callable[[str, str], Awaitable[None] | None]


class JoinError(RuntimeError):
    """The bot could not get into the meeting (denied, timed out, blocked, wrong link)."""


@dataclass
class BotCallbacks:
    on_audio: AudioCallback
    on_chat: ChatCallback
    on_status: StatusCallback


class MeetingBot(ABC):
    platform: str = "unknown"

    @abstractmethod
    async def start(self) -> None:
        """Open the meeting and join. Returns once the bot is in the call, raises JoinError otherwise."""

    @abstractmethod
    async def wait_until_ended(self) -> str:
        """Block until the meeting ends or the bot is removed; returns the reason."""

    @abstractmethod
    async def speak(self, wav: bytes) -> float:
        """Play a WAV into the bot's microphone; returns the duration in seconds."""

    @abstractmethod
    async def send_chat(self, text: str) -> bool: ...

    @abstractmethod
    async def leave(self) -> None: ...

    async def diagnostics(self) -> dict:
        return {}


def detect_platform(url: str) -> str:
    u = url.strip().lower()
    if re.search(r"(^|//)meet\.google\.com/", u):
        return "google_meet"
    if re.search(r"(^|//)(teams\.microsoft\.com|teams\.live\.com|[\w.-]*\.teams\.microsoft\.us)/", u):
        return "teams"
    if "/mock/" in u:
        return "mock_meet" if "teams" not in u else "mock_teams"
    return "unknown"

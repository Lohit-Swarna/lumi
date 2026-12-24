"""Common interface for meeting bots."""
from __future__ import annotations

import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

import numpy as np

AudioCallback = Callable[[np.ndarray], Awaitable[None] | None]
ChatCallback = Callable[[str, str], Awaitable[None] | None]
StatusCallback = Callable[[str, str], Awaitable[None] | None]
SpeakerCallback = Callable[[str, float, "float | None"], Awaitable[None] | None]
ParticipantsCallback = Callable[[list[str]], Awaitable[None] | None]
EventCallback = Callable[[str, dict[str, Any]], Awaitable[None] | None]

# --- join outcomes (v4 contract) -------------------------------------------------------------
JOINED = "joined"
WAITING_ADMISSION = "waiting_admission"
DECLINED = "declined"          # the host said no: stay out, no fallback
REMOVED = "removed"            # taken out by the host: stay out
ENDED = "ended"                # the call is over
AUTH_REQUIRED = "auth_required"  # the meeting needs a signed-in account: fallback to local listening


def failed(reason: str) -> str:
    """``failed:<reason>``: a technical failure; the session falls back to local listening."""
    code = re.sub(r"[^a-z0-9_]+", "_", reason.lower()).strip("_") or "unknown"
    return f"failed:{code}"


def is_fallback_outcome(outcome: str) -> bool:
    """Outcomes after which listening on this computer is the right fallback (contract: failed:*, auth_required)."""
    return outcome == AUTH_REQUIRED or outcome.startswith("failed:")


class JoinError(RuntimeError):
    """The bot could not get into the meeting (denied, timed out, blocked, wrong link).

    ``outcome`` is one of the v4 join outcomes: ``declined``, ``removed``, ``ended``, ``auth_required`` or
    ``failed:<reason>`` (default ``failed:unknown`` for code that raises a plain JoinError).
    """

    def __init__(self, message: str = "", outcome: str = "") -> None:
        super().__init__(message)
        self.outcome = outcome or failed("unknown")

    @property
    def fallback(self) -> bool:
        return is_fallback_outcome(self.outcome)


def _noop(*_args: Any, **_kwargs: Any) -> None:
    return None


@dataclass
class BotCallbacks:
    on_audio: AudioCallback
    on_chat: ChatCallback
    on_status: StatusCallback
    # v4, optional (default no-op):
    #: active speaker changes: called with end=None when a person starts speaking and again with the end time
    #: when they stop; times are monotonic seconds since the bot joined.
    on_speaker: SpeakerCallback = field(default=_noop)
    #: the other participants' display names (Lumi itself excluded), on every change
    on_participants: ParticipantsCallback = field(default=_noop)
    #: ``muted_by_host``, ``platform_changed`` {platform, missing}, ``rejoining`` {attempt}, ``removed`` and
    #: (informational) ``rejoined`` {attempt}, ``network_lost``
    on_event: EventCallback = field(default=_noop)


class MeetingBot(ABC):
    platform: str = "unknown"
    #: current join outcome (see the constants above); "" before the join finished
    outcome: str = ""
    #: True once the host muted the bot: speak() returns 0 without playing
    muted_by_host: bool = False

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

    async def screenshot_shared_screen(self) -> bytes | None:
        """PNG of the content someone presents in the call, or None when nothing is shared."""
        return None


ZOOM_HOST = r"(?:[\w-]+\.)*(?:zoom\.us|zoomgov\.com)"


def detect_platform(url: str) -> str:
    u = url.strip().lower()
    if re.search(r"(^|//)meet\.google\.com/", u):
        return "google_meet"
    if re.search(r"(^|//)(teams\.microsoft\.com|teams\.live\.com|[\w.-]*\.teams\.microsoft\.us)/", u):
        return "teams"
    if u.startswith(("zoommtg:", "zoomus:")):
        return "unknown"  # the desktop-app protocol link: not supported, use an https link
    if re.search(rf"(^|//){ZOOM_HOST}/(j|w|s|wc|my)/", u):
        return "zoom"
    if "/mock/" in u:
        if "/mock/zoom/" in u:
            return "mock_zoom"
        return "mock_meet" if "teams" not in u else "mock_teams"
    return "unknown"

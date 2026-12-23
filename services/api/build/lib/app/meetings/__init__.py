from __future__ import annotations

from pathlib import Path

from ..config import Settings
from .base import BotCallbacks, JoinError, MeetingBot, detect_platform
from .google_meet import GoogleMeetBot, normalize_meet_url
from .teams import TeamsBot

PLATFORMS = {
    "google_meet": GoogleMeetBot,
    "teams": TeamsBot,
    # the bundled mock meetings (served at /mock/...) reuse the real drivers
    "mock_meet": GoogleMeetBot,
    "mock_teams": TeamsBot,
}


def build_bot(platform: str, url: str, bot_name: str, callbacks: BotCallbacks, settings: Settings) -> MeetingBot:
    cls = PLATFORMS.get(platform)
    if cls is None:
        raise ValueError(f"unsupported platform {platform!r}")
    profile_key = "google" if platform == "google_meet" else ("teams" if platform == "teams" else None)
    profile = Path(settings.browser_profile_dir) / profile_key if profile_key else None
    return cls(url, bot_name, callbacks, headless=settings.browser_headless, executable_path=settings.browser_executable,
               profile_dir=profile, join_timeout_s=settings.join_timeout_s, leave_when_alone_s=settings.leave_when_alone_s,
               max_minutes=settings.max_meeting_minutes)


__all__ = ["BotCallbacks", "JoinError", "MeetingBot", "build_bot", "detect_platform", "normalize_meet_url", "PLATFORMS"]

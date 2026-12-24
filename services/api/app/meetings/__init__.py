from __future__ import annotations

from pathlib import Path
from typing import Any

from ..config import Settings
from .base import (AUTH_REQUIRED, DECLINED, ENDED, JOINED, REMOVED, WAITING_ADMISSION, BotCallbacks, JoinError,
                   MeetingBot, detect_platform, failed, is_fallback_outcome)
from .browser import BotOptions
from .google_meet import GoogleMeetBot, normalize_meet_url
from .teams import TeamsBot
from .zoom import ZoomBot, parse_zoom_link, zoom_web_client_url

PLATFORMS = {
    "google_meet": GoogleMeetBot,
    "teams": TeamsBot,
    "zoom": ZoomBot,
    # the bundled mock meetings (served at /mock/...) reuse the real drivers
    "mock_meet": GoogleMeetBot,
    "mock_teams": TeamsBot,
    "mock_zoom": ZoomBot,
}
PROFILE_KEYS = {"google_meet": "google", "teams": "teams", "zoom": "zoom"}


def bot_options(settings: Settings, bot: Any = None, platform: str = "") -> BotOptions:
    """Timers from the ``bot`` runtime settings (or the engine settings), browser choices from the engine."""
    if bot is not None:
        admission, alone = float(bot.admission_timeout_s), float(bot.alone_timeout_s)
        max_s, headless = float(bot.max_duration_h) * 3600, bool(bot.headless)
    else:
        admission, alone = float(settings.join_timeout_s), float(settings.leave_when_alone_s)
        max_s, headless = float(settings.max_meeting_minutes) * 60, bool(settings.browser_headless)
    key = PROFILE_KEYS.get(platform)
    data_dir = Path(settings.data_dir)
    return BotOptions(admission_timeout_s=admission, alone_timeout_s=alone, max_duration_s=max_s, headless=headless,
                      executable_path=settings.browser_executable or "",
                      prefer_system_browser=bool(getattr(settings, "desktop", False)),
                      profile_dir=Path(settings.browser_profile_dir) / key if key else None,
                      run_dir=data_dir / "bot" / "profiles", data_dir=data_dir)


def build_bot(platform: str, url: str, bot_name: str, callbacks: BotCallbacks, settings: Settings,
              bot: Any = None) -> MeetingBot:
    """``bot``: the ``bot`` section of the runtime settings (admission_timeout_s, max_duration_h,
    alone_timeout_s, headless); without it the engine settings' timers are used."""
    cls = PLATFORMS.get(platform)
    if cls is None:
        raise ValueError(f"unsupported platform {platform!r}")
    return cls(url, bot_name, callbacks, options=bot_options(settings, bot, platform))


__all__ = ["BotCallbacks", "BotOptions", "JoinError", "MeetingBot", "build_bot", "bot_options", "detect_platform",
           "normalize_meet_url", "parse_zoom_link", "zoom_web_client_url", "PLATFORMS", "JOINED", "WAITING_ADMISSION",
           "DECLINED", "REMOVED", "ENDED", "AUTH_REQUIRED", "failed", "is_fallback_outcome"]

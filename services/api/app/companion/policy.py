"""Join policy of the desktop companion: may Lumi join the meeting it just noticed?

The backend is the single source of truth: the desktop app, the browser extension and the calendar
watcher report what they see, and this decides.

Order: a snooze (``snooze_until`` in the future) pauses everything; then the per-app override
(``companion.apps[app]``) if it is not ``inherit``; then ``join_policy``. ``calendar`` joins meetings
found in the configured calendars and asks for the rest.
"""
from __future__ import annotations

from datetime import datetime, timezone

from ..runtime_settings import COMPANION_APPS, CompanionSettings

DECISIONS = ("ask", "join", "quiet", "ignore")
APP_LABELS = {"google_meet": "Google Meet", "teams": "Microsoft Teams", "zoom": "Zoom", "webex": "Webex",
              "slack": "Slack", "other": "this app"}


def normalize_app(app: str) -> str:
    return app if app in COMPANION_APPS else "other"


def evaluate(companion: CompanionSettings, app: str, *, on_calendar: bool = False,
             now: datetime | None = None) -> tuple[str, str]:
    """-> (decision, reason). decision is one of ask | join | quiet | ignore."""
    now = now or datetime.now(timezone.utc)
    app = normalize_app(app)
    label = APP_LABELS[app]
    if companion.snoozed(now):
        return "ignore", f"Paused until {companion.snooze_until}"
    override = companion.app_policy(app)
    if override != "inherit":
        return _apply(override, f"your setting for {label}")
    policy = companion.join_policy
    if policy == "calendar":
        if on_calendar:
            return "join", "The meeting is on your calendar"
        return "ask", "The meeting is not on your calendar"
    return _apply(policy, "your join setting")


def _apply(policy: str, why: str) -> tuple[str, str]:
    if policy == "auto":
        return "join", f"Joining without asking ({why})"
    if policy == "quiet":
        return "quiet", f"Joining quietly to take notes ({why})"
    if policy == "never":
        return "ignore", f"Not joining ({why})"
    return "ask", f"Asking first ({why})"

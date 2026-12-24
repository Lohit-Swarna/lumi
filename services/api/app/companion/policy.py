"""Join policy of the desktop companion: may Lumi join the meeting it just noticed?

The backend is the single source of truth: the desktop app, the browser extension and the calendar
watcher report what they see, and this decides.

Order: a snooze (``snooze_until`` in the future) pauses everything; then outside guests on a calendar
meeting when the guest mode is ``stay_out`` (decision ``never``); then the per-event choice made on the
calendar (``skip`` never offers; ``join`` joins without asking, though ``quiet`` and ``never`` settings
still apply); then the per-app override (``companion.apps[app]``) if it is not ``inherit``; then
``join_policy``. ``calendar`` joins meetings found in the configured calendars and asks for the rest.
"""
from __future__ import annotations

from datetime import datetime, timezone

from ..runtime_settings import COMPANION_APPS, CompanionSettings

DECISIONS = ("ask", "join", "quiet", "ignore", "never")
GUESTS_INVITED = "Outside guests are invited"
APP_LABELS = {"google_meet": "Google Meet", "teams": "Microsoft Teams", "zoom": "Zoom", "webex": "Webex",
              "slack": "Slack", "other": "this app"}


def normalize_app(app: str) -> str:
    return app if app in COMPANION_APPS else "other"


def evaluate(companion: CompanionSettings, app: str, *, on_calendar: bool = False,
             now: datetime | None = None, choice: str | None = None, has_guests: bool = False,
             guest_mode: str = "allow") -> tuple[str, str]:
    """-> (decision, reason). decision is one of ask | join | quiet | ignore | never."""
    now = now or datetime.now(timezone.utc)
    app = normalize_app(app)
    label = APP_LABELS[app]
    if companion.snoozed(now):
        return "ignore", f"Paused until {companion.snooze_until}"
    if has_guests and guest_mode == "stay_out":
        return "never", GUESTS_INVITED
    if choice == "skip":
        return "ignore", "You chose to skip this meeting"
    if choice == "join":
        base, why = _base(companion, app, label, on_calendar=True)
        if base in ("quiet", "ignore"):
            return base, why
        return "join", "You added Lumi to this meeting"
    return _base(companion, app, label, on_calendar=on_calendar)


def _base(companion: CompanionSettings, app: str, label: str, *, on_calendar: bool) -> tuple[str, str]:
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

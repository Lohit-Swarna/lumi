"""Meetings the companion noticed ("detections") and what happens when the user answers.

A detection is kept in memory and written to the ``detections`` table (so it survives a restart of
the backend). Reports of the same meeting (same link, else same app and title) within
``detection_dedupe_s`` (10 min) of the last report return the existing detection, so the desktop app
can report what it sees as often as it likes without prompting twice.

Detection object (``/api/companion/detections``)::

    {"id", "source": "desktop|extension|calendar", "app", "title", "url", "started_at",
     "decision": "ask|join|quiet|ignore", "reason", "expires_at", "created_at", "last_seen_at",
     "status": "pending|joined|declined|expired|ignored", "meeting_id", "mode", "on_calendar"}
"""
from __future__ import annotations

import logging
import re
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from ..db import new_id
from ..meetings import detect_platform, normalize_meet_url
from ..runtime_settings import CompanionSettings
from .calendar import CalendarWatcher, meeting_key
from .policy import APP_LABELS, evaluate, normalize_app

log = logging.getLogger(__name__)

MAX_DETECTIONS = 500
BOT_PLATFORMS = {"google_meet", "teams"}


class CompanionError(ValueError):
    """A request that cannot be carried out (HTTP 422)."""


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def _parse(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def dedupe_key(app: str, url: str | None, title: str | None) -> str:
    if url:
        return "url:" + meeting_key(url)
    t = re.sub(r"\s+", " ", (title or "").lower()).strip()
    return f"app:{app}|{t}"


class CompanionService:
    def __init__(self, services, manager, calendar: CalendarWatcher | None = None,  # noqa: ANN001
                 clock: Callable[[], datetime] = utcnow):
        self.s = services
        self.mgr = manager
        self.calendar = calendar
        self.clock = clock
        self.detections: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._load()

    # ------------------------------------------------------------------ store
    def _load(self) -> None:
        try:
            self.s.db.delete_detections_older_than(self.clock() - timedelta(days=7))  # they are only useful briefly
            rows = self.s.db.recent_detections(self.clock() - timedelta(days=1))
        except Exception as e:  # noqa: BLE001
            log.warning("could not load detections: %s", type(e).__name__)
            return
        for d in rows:
            self.detections[d["id"]] = d

    def _save(self, d: dict[str, Any]) -> None:
        self.detections[d["id"]] = d
        self.detections.move_to_end(d["id"])
        while len(self.detections) > MAX_DETECTIONS:
            self.detections.popitem(last=False)
        try:
            self.s.db.save_detection(d)
        except Exception as e:  # noqa: BLE001 - the in-memory copy still works
            log.warning("could not store detection: %s", type(e).__name__)

    def _publish(self, kind: str, d: dict[str, Any]) -> None:
        self.s.bus.publish("", kind, public(d))

    @property
    def settings(self) -> CompanionSettings:
        return self.s.runtime.current().companion

    def get(self, detection_id: str) -> dict[str, Any] | None:
        self._expire()
        return self.detections.get(detection_id)

    def _expire(self) -> None:
        now = self.clock()
        for d in list(self.detections.values()):
            if d["status"] == "pending" and (exp := _parse(d.get("expires_at"))) is not None and now >= exp:
                d["status"] = "expired"
                self._save(d)
                self._publish("detection_updated", d)

    def list(self, active: bool = False) -> list[dict[str, Any]]:
        self._expire()
        items = list(self.detections.values())
        if active:
            items = [d for d in items if d["status"] == "pending"]
        return [public(d) for d in reversed(items)]

    # ------------------------------------------------------------------ reporting
    def on_calendar(self, app: str, url: str | None, title: str | None) -> bool:
        if self.calendar is None:
            return False
        return self.calendar.match(app=app, url=url, title=title, now=self.clock()) is not None

    async def report(self, *, source: str, app: str, title: str = "", url: str = "",
                     started_at: str | None = None) -> dict[str, Any]:
        app = normalize_app(app)
        url = (url or "").strip()
        if url and app == "other":
            from .calendar import app_for_url
            app = app_for_url(url)
        title = " ".join((title or "").split())[:200]
        now = self.clock()
        self._expire()
        key = dedupe_key(app, url, title)
        window = timedelta(seconds=self.s.settings.detection_dedupe_s)
        for d in reversed(self.detections.values()):
            last = _parse(d.get("last_seen_at")) or _parse(d.get("created_at"))
            if d.get("key") == key and last is not None and now - last < window:
                d["last_seen_at"] = _iso(now)
                if title and not d.get("title"):
                    d["title"] = title
                self._save(d)
                return public(d)
        companion = self.settings
        on_cal = source == "calendar" or self.on_calendar(app, url or None, title or None)
        decision, reason = evaluate(companion, app, on_calendar=on_cal, now=now)
        timeout = timedelta(seconds=companion.ask_timeout_s)
        d: dict[str, Any] = {
            "id": new_id(), "source": source, "app": app, "title": title, "url": url,
            "started_at": started_at, "decision": decision, "reason": reason,
            "expires_at": _iso(now + timeout) if decision != "ignore" else _iso(now),
            "created_at": _iso(now), "last_seen_at": _iso(now),
            "status": "ignored" if decision == "ignore" else "pending",
            "meeting_id": None, "mode": None, "on_calendar": on_cal, "key": key,
        }
        self._save(d)
        self._publish("meeting_detected", d)
        if decision in ("join", "quiet") and companion.join_mode == "participant_bot" and self._bot_platform(url):
            # nothing else can join for the user here: start the visible participant right away
            try:
                await self._join(d, "participant_bot")
            except CompanionError as e:
                d["reason"] = f"{reason}. Could not join: {e}"
                self._save(d)
                self._publish("detection_updated", d)
        return public(d)

    # ------------------------------------------------------------------ answering
    async def respond(self, detection_id: str, action: str, mode: str | None = None,
                      snooze_minutes: int | None = None) -> dict[str, Any]:
        d = self.get(detection_id)
        if d is None:
            raise KeyError(detection_id)
        out: dict[str, Any] = {}
        if action == "join":
            out = await self._join(d, mode or self.settings.join_mode)
        elif action == "always_app":
            self._set_app(d["app"], "auto")
            out = await self._join(d, mode or self.settings.join_mode)
        elif action == "never_app":
            self._set_app(d["app"], "never")
            self._close(d, "declined", f"Never joining {APP_LABELS.get(d['app'], 'this app')}")
        elif action == "decline":
            self._close(d, "declined", "Declined")
        elif action == "snooze":
            minutes = snooze_minutes or 60
            until = self.clock() + timedelta(minutes=minutes)
            self.s.runtime.update({"companion": {"snooze_until": _iso(until)}})
            self._close(d, "declined", f"Paused until {_iso(until)}")
        else:  # pragma: no cover - validated by the API model
            raise CompanionError(f"unknown action {action!r}")
        return {"detection": public(d), **out}

    def _set_app(self, app: str, policy: str) -> None:
        self.s.runtime.update({"companion": {"apps": {normalize_app(app): policy}}})

    def _close(self, d: dict[str, Any], status: str, reason: str) -> None:
        d["status"] = status
        d["reason"] = reason
        self._save(d)
        self._publish("detection_updated", d)

    @staticmethod
    def _bot_platform(url: str) -> str | None:
        if not url:
            return None
        platform = detect_platform(normalize_meet_url(url))
        return platform if platform in BOT_PLATFORMS else None

    async def _join(self, d: dict[str, Any], mode: str) -> dict[str, Any]:
        from ..services.manager import CapacityError
        live = d.get("meeting_id") and d["meeting_id"] in self.mgr.sessions
        if d["status"] == "joined" and live:
            m = self.s.db.get_meeting(d["meeting_id"])
            return self._joined(d, m.to_dict() if m else None)
        quiet = d["decision"] == "quiet"
        rt = self.s.runtime.current()
        try:
            if mode == "participant_bot":
                if not d.get("url"):
                    raise CompanionError("Lumi needs the meeting link to join as a participant. "
                                         "Join with listen_local, or open the meeting from its link.")
                if self._bot_platform(d["url"]) is None:
                    raise CompanionError("Lumi can join as a participant only in Google Meet and Microsoft Teams; "
                                         "use listen_local for this meeting.")
                meeting = await self.mgr.start(url=d["url"], title=d.get("title") or "", mode="bot",
                                               response_policy="silent" if quiet else None)
            else:
                meeting = await self.mgr.start(
                    url=d.get("url") or "", platform=d["app"], title=d.get("title") or "", mode="local",
                    response_policy="silent" if quiet else ("suggest" if rt.assistant.response_policy == "auto"
                                                            else rt.assistant.response_policy),
                    voice_replies=False, chat_replies=False)
        except CapacityError as e:
            raise CompanionError(str(e)) from e
        except CompanionError:
            raise
        except ValueError as e:
            raise CompanionError(str(e)) from e
        d.update(status="joined", meeting_id=meeting["id"], mode=mode)
        self._save(d)
        self._publish("detection_updated", d)
        return self._joined(d, meeting)

    @staticmethod
    def _joined(d: dict[str, Any], meeting: dict[str, Any] | None) -> dict[str, Any]:
        out: dict[str, Any] = {"meeting": meeting}
        if d.get("mode") == "listen_local" and meeting:
            out["stream_url"] = f"/api/extension/sessions/{meeting['id']}/stream"
        return out

    # ------------------------------------------------------------------ calendar
    async def on_calendar_event(self, ev) -> None:  # noqa: ANN001
        await self.report(source="calendar", app=ev.app, title=ev.title, url=ev.url or "",
                          started_at=_iso(ev.start))

    def health(self) -> dict[str, Any]:
        self._expire()
        out: dict[str, Any] = {"pending": sum(1 for d in self.detections.values() if d["status"] == "pending"),
                               "join_policy": self.settings.join_policy, "snoozed": self.settings.snoozed(self.clock())}
        if self.calendar is not None and self.settings.calendar_ics_urls:
            st = self.calendar.status()
            out["calendar"] = {"calendars": len(st["calendars"]), "events": st["events"],
                               "ok": all(c["ok"] for c in st["calendars"])}
        return out


def public(d: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in d.items() if k != "key"}

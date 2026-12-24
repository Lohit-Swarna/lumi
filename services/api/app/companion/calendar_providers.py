"""Calendars of the signed-in account (interfaces.md v4): Google Calendar and Microsoft 365 / Outlook.

The desktop app pushes a short-lived, read-only calendar access token (``PUT /api/account``); this
module reads the same window as the ICS watcher (a day back, two days ahead) and maps the events into
:class:`~app.companion.calendar.CalendarEvent`, so they join the ICS events in the one list the
companion uses (calendar join policy, per-event choices, guests).

- Google: ``GET /calendar/v3/calendars/primary/events`` with ``singleEvents=true&orderBy=startTime``.
- Microsoft Graph: ``GET /v1.0/me/calendarView`` with ``Prefer: outlook.timezone="UTC"``.

The meeting link comes from ``hangoutLink`` / ``conferenceData`` video entry points /
``onlineMeeting.joinUrl``, else from a known meeting link in the location or description. The
organizer goes into ``meta["organizer"]`` (and into the attendees, so outside organizers count as
guests). Tokens are never logged.
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from urllib.parse import urlparse

import httpx

from .calendar import CalendarEvent, app_for_url, find_meeting_link

log = logging.getLogger(__name__)

GOOGLE_EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
GRAPH_CALENDAR_VIEW = "https://graph.microsoft.com/v1.0/me/calendarView"
MAX_PAGES = 5
NEEDS_PERMISSION = "Lumi needs permission to see your calendar again. Open Lumi on this computer to allow it."
UNREACHABLE = "Lumi couldn't reach your calendar. It will try again in a few minutes."
UNREADABLE = "Your calendar couldn't be read right now. Lumi will try again in a few minutes."


class CalendarAuthError(Exception):
    """The provider refused the token (expired or permission taken back)."""


def _z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _emails(values: list[Any]) -> list[str]:
    out: list[str] = []
    for v in values:
        e = str(v or "").strip().lower()
        if "@" in e and len(e) <= 254 and " " not in e and e not in out:
            out.append(e)
    return out[:200]


def _https(url: Any) -> str | None:
    u = str(url or "").strip()
    return u if u.startswith("https://") and len(u) <= 2000 else None


# ------------------------------------------------------------------ Google
def _google_time(value: dict[str, Any] | None) -> datetime | None:
    if not value or not value.get("dateTime"):
        return None  # all-day events have only "date": not a meeting
    try:
        dt = datetime.fromisoformat(str(value["dateTime"]).replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def google_event(item: dict[str, Any]) -> CalendarEvent | None:
    """One Google Calendar event resource → CalendarEvent (None for cancelled or all-day events)."""
    if item.get("status") == "cancelled":
        return None
    start, end = _google_time(item.get("start")), _google_time(item.get("end"))
    if start is None:
        return None
    if end is None or end <= start:
        end = start + timedelta(minutes=30)
    url = _https(item.get("hangoutLink"))
    if not url:
        for ep in (item.get("conferenceData") or {}).get("entryPoints") or []:
            if ep.get("entryPointType") == "video" and _https(ep.get("uri")):
                url = _https(ep.get("uri"))
                break
    if not url:
        url = find_meeting_link(item.get("location"), item.get("description"))
    organizer = _emails([(item.get("organizer") or {}).get("email")])
    attendees = _emails([a.get("email") for a in item.get("attendees") or [] if not a.get("resource")])
    for o in organizer:
        if o not in attendees:
            attendees.append(o)
    uid = str(item.get("iCalUID") or item.get("id") or "")
    meta = {"source": "google", "organizer": organizer[0] if organizer else ""}
    if item.get("id"):
        meta["event_id"] = str(item["id"])
    return CalendarEvent(uid=uid or f"google-{_z(start)}", title=str(item.get("summary") or "").strip()[:200],
                         start=start, end=end, url=url, app=app_for_url(url) if url else "other",
                         meta=meta, attendees=attendees)


# ------------------------------------------------------------------ Microsoft Graph
_GRAPH_DT = re.compile(r"^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)?$")


def _graph_time(value: dict[str, Any] | None) -> datetime | None:
    if not value or not value.get("dateTime"):
        return None
    m = _GRAPH_DT.match(str(value["dateTime"]).strip())
    if not m:
        return None
    base, frac, offset = m.groups()
    dt = datetime.fromisoformat(base + (f".{frac[:6].ljust(6, '0')}" if frac else "") + (offset or "").replace("Z", "+00:00"))
    if dt.tzinfo is None:
        tz_name = str(value.get("timeZone") or "UTC")
        tz: Any = timezone.utc
        if tz_name.upper() not in ("UTC", "ETC/UTC", "GMT"):
            try:
                from zoneinfo import ZoneInfo
                tz = ZoneInfo(tz_name)
            except Exception:  # noqa: BLE001 - Windows zone names: Lumi asks for UTC, so this is rare
                tz = timezone.utc
        dt = dt.replace(tzinfo=tz)
    return dt.astimezone(timezone.utc)


def graph_event(item: dict[str, Any]) -> CalendarEvent | None:
    """One Microsoft Graph event (from ``calendarView``) → CalendarEvent."""
    if item.get("isCancelled") or item.get("isAllDay"):
        return None
    start, end = _graph_time(item.get("start")), _graph_time(item.get("end"))
    if start is None:
        return None
    if end is None or end <= start:
        end = start + timedelta(minutes=30)
    url = _https((item.get("onlineMeeting") or {}).get("joinUrl")) or _https(item.get("onlineMeetingUrl"))
    if not url:
        url = find_meeting_link((item.get("location") or {}).get("displayName"), (item.get("body") or {}).get("content"),
                                item.get("bodyPreview"))
    organizer = _emails([((item.get("organizer") or {}).get("emailAddress") or {}).get("address")])
    attendees = _emails([((a or {}).get("emailAddress") or {}).get("address") for a in item.get("attendees") or []
                         if (a or {}).get("type") != "resource"])
    for o in organizer:
        if o not in attendees:
            attendees.append(o)
    uid = str(item.get("iCalUId") or item.get("id") or "")
    meta = {"source": "microsoft", "organizer": organizer[0] if organizer else ""}
    if item.get("id"):
        meta["event_id"] = str(item["id"])
    return CalendarEvent(uid=uid or f"microsoft-{_z(start)}", title=str(item.get("subject") or "").strip()[:200],
                         start=start, end=end, url=url, app=app_for_url(url) if url else "other",
                         meta=meta, attendees=attendees)


# ------------------------------------------------------------------ the source
class ProviderCalendar:
    """A calendar source for :class:`~app.companion.calendar.CalendarWatcher` (``add_source``)."""

    def __init__(self, account, *, transport: httpx.AsyncBaseTransport | None = None,  # noqa: ANN001
                 user_agent: str = "Lumi/1.0", past: timedelta = timedelta(days=1),
                 future: timedelta = timedelta(days=2),
                 clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc)):
        self.account = account
        self.past = past
        self.future = future
        self.clock = clock
        self._client = httpx.AsyncClient(timeout=20.0, transport=transport, follow_redirects=False,
                                         headers={"User-Agent": user_agent, "Accept": "application/json"})

    def active(self) -> bool:
        return self.account.calendar_provider() is not None

    async def fetch(self, now: datetime | None = None) -> list[CalendarEvent]:
        now = now or self.clock()
        token = self.account.calendar_token(now)
        if token is None:
            if self.account.calendar_provider() is not None:
                self.account.record_sync(False, NEEDS_PERMISSION)
            return []
        provider, access = token
        try:
            if provider == "google":
                events = await self._google(access, now)
            elif provider == "microsoft":
                events = await self._graph(access, now)
            else:
                return []
        except CalendarAuthError:
            log.info("%s calendar: permission refused", provider)
            self.account.record_sync(False, NEEDS_PERMISSION)
            return []
        except httpx.HTTPError as e:
            log.info("%s calendar not reachable (%s)", provider, type(e).__name__)
            self.account.record_sync(False, UNREACHABLE)
            return []
        except Exception as e:  # noqa: BLE001
            log.info("%s calendar could not be read (%s)", provider, type(e).__name__)
            self.account.record_sync(False, UNREADABLE)
            return []
        self.account.record_sync(True)
        return events

    async def _get(self, url: str, access: str, params: dict[str, Any] | None = None,
                   headers: dict[str, str] | None = None) -> dict[str, Any]:
        r = await self._client.get(url, params=params, headers={"Authorization": f"Bearer {access}", **(headers or {})})
        if r.status_code in (401, 403):
            raise CalendarAuthError(str(r.status_code))
        if r.status_code >= 400:
            raise RuntimeError(f"HTTP {r.status_code}")
        data = r.json()
        if not isinstance(data, dict):
            raise RuntimeError("unexpected answer")
        return data

    async def _google(self, access: str, now: datetime) -> list[CalendarEvent]:
        params: dict[str, Any] = {"timeMin": _z(now - self.past), "timeMax": _z(now + self.future), "singleEvents": "true",
                                  "orderBy": "startTime", "maxResults": 250}
        out: list[CalendarEvent] = []
        for _ in range(MAX_PAGES):
            data = await self._get(GOOGLE_EVENTS, access, params)
            for item in data.get("items") or []:
                ev = google_event(item) if isinstance(item, dict) else None
                if ev is not None:
                    out.append(ev)
            token = data.get("nextPageToken")
            if not token:
                break
            params = {**params, "pageToken": token}
        return sorted(out, key=lambda e: e.start)

    async def _graph(self, access: str, now: datetime) -> list[CalendarEvent]:
        url = GRAPH_CALENDAR_VIEW
        params: dict[str, Any] | None = {
            "startDateTime": _z(now - self.past), "endDateTime": _z(now + self.future), "$top": 100,
            "$orderby": "start/dateTime",
            "$select": "id,iCalUId,subject,start,end,isAllDay,isCancelled,location,body,bodyPreview,onlineMeeting,"
                       "onlineMeetingUrl,attendees,organizer",
        }
        headers = {"Prefer": 'outlook.timezone="UTC", outlook.body-content-type="text"'}
        out: list[CalendarEvent] = []
        for _ in range(MAX_PAGES):
            data = await self._get(url, access, params, headers)
            for item in data.get("value") or []:
                ev = graph_event(item) if isinstance(item, dict) else None
                if ev is not None:
                    out.append(ev)
            nxt = data.get("@odata.nextLink")
            if not nxt:
                break
            p = urlparse(str(nxt))
            if p.scheme != "https" or p.hostname != "graph.microsoft.com":
                break  # never send the token anywhere else
            url, params = str(nxt), None
        return sorted(out, key=lambda e: e.start)

    async def aclose(self) -> None:
        await self._client.aclose()


__all__ = ["GOOGLE_EVENTS", "GRAPH_CALENDAR_VIEW", "CalendarAuthError", "ProviderCalendar", "google_event",
           "graph_event"]

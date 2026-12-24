"""Calendar watcher: reads the user's own private calendar links (ICS / webcal) and reports meetings.

Every ``refresh_s`` (10 min) each configured link is fetched (with ``If-None-Match`` /
``If-Modified-Since``, so unchanged calendars cost one small request) and parsed with ``icalendar``
(BSD-2-Clause); recurring events are expanded with ``python-dateutil`` (Apache-2.0/BSD). Every
``check_s`` (1 min) events that start within ``lead_s`` or are running now and carry a Google Meet,
Teams, Zoom, Webex or Slack link are reported as detections with ``source: "calendar"``. The same
events decide the ``calendar`` join policy for meetings reported by the desktop app or the extension.

Calendar links are secrets (anyone with the link can read the calendar): they are never logged.
"""
from __future__ import annotations

import asyncio
import difflib
import hashlib
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable
from urllib.parse import unquote, urlparse

import httpx

log = logging.getLogger(__name__)

MAX_ICS_BYTES = 5_000_000
DEFAULT_DURATION = timedelta(minutes=30)
_LINK = re.compile(
    r"https?://(?:"
    r"meet\.google\.com/[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}"
    r"|teams\.microsoft\.com/(?:l/meetup-join|meet)/[^\s\"'<>\\]+"
    r"|teams\.live\.com/meet/[^\s\"'<>\\]+"
    r"|(?:[\w-]+\.)*zoom\.us/(?:j|my|w|wc/join)/[^\s\"'<>\\]+"
    r"|[\w-]+\.webex\.com/[^\s\"'<>\\]+"
    r"|app\.slack\.com/huddle/[^\s\"'<>\\]+"
    r")", re.I)


def app_for_url(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if host == "meet.google.com":
        return "google_meet"
    if host.endswith("teams.microsoft.com") or host.endswith("teams.live.com"):
        return "teams"
    if host == "zoom.us" or host.endswith(".zoom.us"):
        return "zoom"
    if host.endswith("webex.com"):
        return "webex"
    if host.endswith("slack.com"):
        return "slack"
    return "other"


def find_meeting_link(*texts: str | None) -> str | None:
    for t in texts:
        if not t:
            continue
        m = _LINK.search(str(t))
        if m:
            return m.group(0).rstrip(".,;)>]")
    return None


def meeting_key(url: str) -> str:
    """A stable identity for a meeting link (the same call reached through different URLs matches)."""
    if not url:
        return ""
    p = urlparse(url.strip())
    host = (p.hostname or "").lower()
    path = unquote(p.path).rstrip("/")
    if host == "meet.google.com":
        m = re.search(r"([a-z]{3,4}-[a-z]{4}-[a-z]{3,4})", path, re.I)
        if m:
            return f"meet:{m.group(1).lower()}"
    if host == "zoom.us" or host.endswith(".zoom.us"):
        m = re.search(r"/(?:j|w|wc/join|wc)/(\d{9,12})", path)
        if m:
            return f"zoom:{m.group(1)}"
    if host.endswith("teams.microsoft.com") or host.endswith("teams.live.com"):
        m = re.search(r"(19:meeting_[^/@]+@thread\.v2)", path)
        if m:
            return f"teams:{m.group(1).lower()}"
        return f"teams:{path.lower()}"
    return f"{host}{path.lower()}"


@dataclass
class CalendarEvent:
    uid: str
    title: str
    start: datetime
    end: datetime
    url: str | None = None
    app: str = "other"
    meta: dict[str, Any] = field(default_factory=dict)
    attendees: list[str] = field(default_factory=list)  # lower-case emails (ATTENDEE mailto:)

    @property
    def key(self) -> str:
        """The meeting link's identity (shared by every occurrence of a series)."""
        return meeting_key(self.url) if self.url else ""

    @property
    def choice_key(self) -> str:
        """This occurrence's identity for the per-event choice (``companion.event_choices``). It starts
        with the end time, so a choice can be pruned once the event is over."""
        digest = hashlib.sha1(f"{self.uid}|{self.start.isoformat()}".encode()).hexdigest()[:12]
        return f"e{int(self.end.timestamp())}-{digest}"

    def to_dict(self) -> dict[str, Any]:
        # the link without its query: Zoom and Webex put the meeting password there
        url = self.url.split("?", 1)[0].split("#", 1)[0] if self.url else self.url
        return {"uid": self.uid, "title": self.title, "start": self.start.isoformat(), "end": self.end.isoformat(),
                "url": url, "app": self.app, "key": self.choice_key, "attendees": list(self.attendees)}


def choice_key_end(key: str) -> datetime | None:
    """The end time encoded in a choice key, or None for a key in another format."""
    m = re.match(r"^e(\d{9,11})-", key or "")
    return datetime.fromtimestamp(int(m.group(1)), timezone.utc) if m else None


def _as_utc(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        if value.tzinfo is None:  # "floating" time: the computer's local time
            value = value.astimezone()
        return value.astimezone(timezone.utc)
    return None  # a date (all-day event) is not a meeting


def _text(component, name: str) -> str:  # noqa: ANN001
    v = component.get(name)
    if v is None:
        return ""
    if isinstance(v, list):
        return " ".join(str(x) for x in v)
    return str(v)


def _attendees(component) -> list[str]:  # noqa: ANN001
    raw = component.get("ATTENDEE")
    if raw is None:
        return []
    out: list[str] = []
    for a in raw if isinstance(raw, list) else [raw]:
        v = str(a).strip()
        if v.lower().startswith("mailto:"):
            v = v[7:]
        v = v.strip().lower()
        if "@" in v and len(v) <= 254 and v not in out:
            out.append(v)
    return out[:200]


def _exdates(component) -> set[datetime]:  # noqa: ANN001
    out: set[datetime] = set()
    raw = component.get("EXDATE")
    if raw is None:
        return out
    for item in raw if isinstance(raw, list) else [raw]:
        for d in getattr(item, "dts", []):
            u = _as_utc(d.dt)
            if u is not None:
                out.add(u)
    return out


def parse_ics(data: bytes | str, *, now: datetime | None = None, past: timedelta = timedelta(days=1),
              future: timedelta = timedelta(days=2)) -> list[CalendarEvent]:
    """Timed events between ``now - past`` and ``now + future`` (recurrences expanded), sorted by start."""
    import icalendar
    from dateutil.rrule import rrulestr

    now = now or datetime.now(timezone.utc)
    lo, hi = now - past, now + future
    cal = icalendar.Calendar.from_ical(data)
    masters: list[Any] = []
    overrides: dict[tuple[str, datetime], Any] = {}
    for comp in cal.walk("VEVENT"):
        if comp.get("RECURRENCE-ID") is not None:
            rid = _as_utc(comp.decoded("RECURRENCE-ID"))
            if rid is not None:
                overrides[(str(comp.get("UID", "")), rid)] = comp
            continue
        masters.append(comp)

    out: list[CalendarEvent] = []

    def make(comp, start: datetime, duration: timedelta, uid: str) -> None:  # noqa: ANN001
        if str(comp.get("STATUS", "")).upper() == "CANCELLED":
            return
        end = start + duration
        if end < lo or start > hi:
            return
        link = find_meeting_link(_text(comp, "X-GOOGLE-CONFERENCE"), _text(comp, "URL"), _text(comp, "LOCATION"),
                                 _text(comp, "X-MICROSOFT-SKYPETEAMSMEETINGURL"), _text(comp, "DESCRIPTION"),
                                 _text(comp, "CONFERENCE"))
        out.append(CalendarEvent(uid=uid, title=_text(comp, "SUMMARY").strip()[:200], start=start, end=end, url=link,
                                 app=app_for_url(link) if link else "other", attendees=_attendees(comp)))

    for comp in masters:
        try:
            start = _as_utc(comp.decoded("DTSTART"))
        except (KeyError, ValueError):
            continue
        if start is None:
            continue
        uid = str(comp.get("UID", "")) or f"event-{len(out)}"
        if comp.get("DTEND") is not None:
            end = _as_utc(comp.decoded("DTEND"))
            duration = (end - start) if end is not None and end > start else DEFAULT_DURATION
        elif comp.get("DURATION") is not None:
            duration = comp.decoded("DURATION")
        else:
            duration = DEFAULT_DURATION
        rule = comp.get("RRULE")
        if rule is None:
            make(comp, start, duration, uid)
            continue
        try:
            rule_text = rule.to_ical().decode()
            original = comp.decoded("DTSTART")
            if isinstance(original, datetime) and original.tzinfo is None:
                original = original.astimezone()
            rr = rrulestr(f"RRULE:{rule_text}", dtstart=original)
            excluded = _exdates(comp)
            for occ in rr.between(lo - duration, hi, inc=True):
                occ_utc = _as_utc(occ)
                if occ_utc is None or occ_utc in excluded:
                    continue
                override = overrides.pop((uid, occ_utc), None)
                if override is not None:
                    o_start = _as_utc(override.decoded("DTSTART")) or occ_utc
                    o_end = _as_utc(override.decoded("DTEND")) if override.get("DTEND") is not None else None
                    make(override, o_start, (o_end - o_start) if o_end and o_end > o_start else duration, uid)
                else:
                    make(comp, occ_utc, duration, uid)
        except Exception as e:  # noqa: BLE001 - one odd rule must not hide the rest of the calendar
            log.info("skipping a recurring event that could not be expanded: %s", type(e).__name__)
            make(comp, start, duration, uid)
    for (uid, _rid), comp in overrides.items():  # moved occurrences whose original date is outside the window
        s = _as_utc(comp.decoded("DTSTART"))
        if s is None:
            continue
        e = _as_utc(comp.decoded("DTEND")) if comp.get("DTEND") is not None else None
        make(comp, s, (e - s) if e and e > s else DEFAULT_DURATION, uid)
    out.sort(key=lambda ev: ev.start)
    return out


class CalendarWatcher:
    def __init__(self, get_urls: Callable[[], list[str]], *, user_agent: str = "Lumi/1.0", refresh_s: float = 600,
                 check_s: float = 60, lead_s: float = 180, transport: httpx.AsyncBaseTransport | None = None,
                 clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc)):
        self.get_urls = get_urls
        self.refresh_s = refresh_s
        self.check_s = check_s
        self.lead_s = lead_s
        self.clock = clock
        self._client = httpx.AsyncClient(timeout=20.0, transport=transport, follow_redirects=True,
                                         headers={"User-Agent": user_agent, "Accept": "text/calendar, */*;q=0.5"})
        self._feeds: dict[str, dict[str, Any]] = {}
        self.events: list[CalendarEvent] = []
        self.last_refresh = 0.0
        # v4: calendars of the signed-in account (calendar_providers.ProviderCalendar): objects with
        # active() -> bool, async fetch(now) -> list[CalendarEvent] and async aclose()
        self.sources: list[Any] = []
        self._dirty = False
        self._wake: asyncio.Event | None = None

    def add_source(self, source: Any) -> None:
        self.sources.append(source)

    def request_refresh(self) -> None:
        """Read the calendars again at the next check (an account's calendar was connected or removed)."""
        self._dirty = True
        if self._wake is not None:
            self._wake.set()

    def _sources_active(self) -> bool:
        return any(s.active() for s in self.sources)

    # ------------------------------------------------------------------ fetching
    async def refresh(self) -> None:
        urls = list(self.get_urls())
        for gone in set(self._feeds) - set(urls):
            self._feeds.pop(gone, None)
        now = self.clock()
        events: list[CalendarEvent] = []
        for i, url in enumerate(urls):
            feed = self._feeds.setdefault(url, {"index": i})
            feed["index"] = i
            try:
                await self._fetch(url, feed)
                feed.pop("error", None)
            except Exception as e:  # noqa: BLE001
                feed["error"] = _describe(e)
                log.info("calendar %d could not be read: %s", i + 1, feed["error"])
            raw = feed.get("raw")
            if raw:
                try:
                    events.extend(await asyncio.to_thread(parse_ics, raw, now=now))
                    feed.pop("parse_error", None)
                except Exception as e:  # noqa: BLE001
                    feed["parse_error"] = f"not a valid calendar file ({type(e).__name__})"
        self._dirty = False
        for src in self.sources:
            if not src.active():
                continue
            try:
                events.extend(await src.fetch(now))
            except Exception:  # noqa: BLE001 - one calendar must not hide the others
                log.exception("account calendar could not be read")
        seen: set[tuple[str, datetime]] = set()
        unique: list[CalendarEvent] = []
        for ev in events:  # the same event from a calendar link and from the account: keep the first
            k = (ev.uid, ev.start)
            if k not in seen:
                seen.add(k)
                unique.append(ev)
        self.events = sorted(unique, key=lambda ev: ev.start)
        self.last_refresh = time.monotonic()

    async def _fetch(self, url: str, feed: dict[str, Any]) -> None:
        headers = {}
        if feed.get("etag"):
            headers["If-None-Match"] = feed["etag"]
        if feed.get("last_modified"):
            headers["If-Modified-Since"] = feed["last_modified"]
        async with self._client.stream("GET", url, headers=headers) as r:
            if r.status_code == 304:
                feed["fetched_at"] = self.clock().isoformat()
                feed["not_modified"] = feed.get("not_modified", 0) + 1
                return
            if r.status_code >= 400:
                raise RuntimeError(f"HTTP {r.status_code}")
            body = bytearray()
            async for chunk in r.aiter_bytes():
                body.extend(chunk)
                if len(body) > MAX_ICS_BYTES:
                    raise RuntimeError("calendar file too large")
            feed["raw"] = bytes(body)
            feed["etag"] = r.headers.get("etag")
            feed["last_modified"] = r.headers.get("last-modified")
            feed["fetched_at"] = self.clock().isoformat()

    # ------------------------------------------------------------------ queries
    def upcoming(self, now: datetime | None = None) -> list[CalendarEvent]:
        """Events with a meeting link that start within ``lead_s`` or are running now."""
        now = now or self.clock()
        lead = timedelta(seconds=self.lead_s)
        return [ev for ev in self.events if ev.url and ev.start - lead <= now < ev.end]

    def scheduled(self, now: datetime | None = None, limit: int = 50) -> list[CalendarEvent]:
        """Events with a meeting link that have not ended yet (the calendar window: about two days)."""
        now = now or self.clock()
        return [ev for ev in self.events if ev.url and ev.end > now][:limit]

    def find(self, choice_key: str) -> CalendarEvent | None:
        return next((ev for ev in self.events if ev.choice_key == choice_key), None)

    def match(self, *, app: str = "", url: str | None = None, title: str | None = None,
              now: datetime | None = None) -> CalendarEvent | None:
        """The calendar event a reported meeting belongs to (same link; else a similar title around now)."""
        now = now or self.clock()
        window = timedelta(minutes=15)
        current = [ev for ev in self.events if ev.start - window <= now <= ev.end + timedelta(minutes=5)]
        key = meeting_key(url) if url else ""
        if key:
            for ev in current:
                if ev.key and ev.key == key:
                    return ev
        t = _norm_title(title)
        if t:
            best, score = None, 0.0
            for ev in current:
                s = difflib.SequenceMatcher(None, t, _norm_title(ev.title)).ratio() if ev.title else 0.0
                if s > score:
                    best, score = ev, s
            if best is not None and score >= 0.6:
                return best
        if not key and not t and app:
            same = [ev for ev in current if ev.app == app and ev.start <= now + timedelta(minutes=5)]
            if len(same) == 1:
                return same[0]
        return None

    def status(self) -> dict[str, Any]:
        feeds = []
        for url, f in sorted(self._feeds.items(), key=lambda kv: kv[1].get("index", 0)):
            feeds.append({"index": f.get("index", 0), "host": urlparse(url).hostname or "", "ok": "error" not in f
                          and "parse_error" not in f, "fetched_at": f.get("fetched_at"),
                          **({"error": f.get("error") or f.get("parse_error")} if ("error" in f or "parse_error" in f) else {})})
        return {"calendars": feeds, "events": len(self.events), "upcoming": [ev.to_dict() for ev in self.scheduled()]}

    # ------------------------------------------------------------------ loop
    async def run(self, on_event: Callable[[CalendarEvent], Awaitable[Any]]) -> None:
        self._wake = asyncio.Event()
        while True:
            self._wake.clear()
            try:
                if not self.get_urls() and not self._sources_active():
                    self.events, self._feeds, self._dirty = [], {}, False
                elif (self._dirty or time.monotonic() - self.last_refresh >= self.refresh_s
                      or set(self._feeds) != set(self.get_urls())):
                    await self.refresh()
                for ev in self.upcoming():
                    try:
                        await on_event(ev)
                    except Exception:  # noqa: BLE001
                        log.exception("calendar detection failed")
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                log.exception("calendar watcher iteration failed")
            try:  # a refresh asked for during this round has set the event already: no wait then
                await asyncio.wait_for(self._wake.wait(), timeout=self.check_s)
            except asyncio.TimeoutError:
                pass

    async def aclose(self) -> None:
        await self._client.aclose()
        for src in self.sources:
            try:
                await src.aclose()
            except Exception:  # noqa: BLE001
                pass


def _norm_title(title: str | None) -> str:
    if not title:
        return ""
    t = title.lower()
    t = re.sub(r"\s*[-|–]\s*(google meet|microsoft teams|zoom( meeting)?|webex|slack)\s*$", "", t)
    t = re.sub(r"^(meet|zoom|teams)\s*[-:–]\s*", "", t)
    return re.sub(r"\s+", " ", t).strip()


def _describe(e: Exception) -> str:
    if isinstance(e, httpx.HTTPError):
        return f"cannot reach the calendar ({type(e).__name__})"
    return str(e)[:200] or type(e).__name__


__all__ = ["CalendarEvent", "CalendarWatcher", "app_for_url", "choice_key_end", "find_meeting_link", "meeting_key",
           "parse_ics"]

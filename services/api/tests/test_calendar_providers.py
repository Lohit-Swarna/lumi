"""v4: Google Calendar and Microsoft Graph events of the signed-in account, merged with ICS calendars."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest

from app.account import AccountService
from app.companion.calendar import CalendarWatcher
from app.companion.calendar_providers import (
    GOOGLE_EVENTS,
    NEEDS_PERMISSION,
    UNREACHABLE,
    ProviderCalendar,
    google_event,
    graph_event,
)
from app.db import Database
from app.services.events import EventBus

T0 = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)
ICS = (Path(__file__).parent / "fixtures" / "calendar.ics").read_bytes()

GOOGLE_ITEMS = [
    {"id": "g1", "iCalUID": "g1@google.com", "status": "confirmed", "summary": "Design review",
     "start": {"dateTime": "2026-12-23T16:00:00+01:00"}, "end": {"dateTime": "2026-12-23T16:45:00+01:00"},
     "hangoutLink": "https://meet.google.com/abc-defg-hij",
     "organizer": {"email": "Priya@Acme.com"},
     "attendees": [{"email": "sam@acme.com"}, {"email": "Room-1@resource.calendar.google.com", "resource": True},
                   {"email": "guest@partner.org"}]},
    {"id": "g2", "summary": "Zoom with vendor", "start": {"dateTime": "2026-12-23T18:00:00Z"},
     "end": {"dateTime": "2026-12-23T18:30:00Z"},
     "conferenceData": {"entryPoints": [{"entryPointType": "phone", "uri": "tel:+1-555"},
                                        {"entryPointType": "video", "uri": "https://acme.zoom.us/j/81234567890?pwd=x"}]}},
    {"id": "g3", "summary": "Link in the location", "start": {"dateTime": "2026-12-24T09:00:00Z"},
     "end": {"dateTime": "2026-12-24T09:30:00Z"},
     "location": "Teams: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0 (online)"},
    {"id": "g4", "summary": "Holiday", "start": {"date": "2026-12-24"}, "end": {"date": "2026-12-25"}},
    {"id": "g5", "status": "cancelled", "summary": "Cancelled", "start": {"dateTime": "2026-12-23T17:00:00Z"},
     "end": {"dateTime": "2026-12-23T17:30:00Z"}, "hangoutLink": "https://meet.google.com/xyz-abcd-xyz"},
]

GRAPH_ITEMS = [
    {"id": "AAMk1", "iCalUId": "040000008200E00074C5B7101A82E008", "subject": "Planning",
     "start": {"dateTime": "2026-12-23T15:00:00.0000000", "timeZone": "UTC"},
     "end": {"dateTime": "2026-12-23T16:00:00.0000000", "timeZone": "UTC"},
     "isOnlineMeeting": True, "onlineMeeting": {"joinUrl": "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0"},
     "organizer": {"emailAddress": {"name": "Ola", "address": "ola@contoso.com"}},
     "attendees": [{"type": "required", "emailAddress": {"address": "Sam@Contoso.com"}},
                   {"type": "resource", "emailAddress": {"address": "room@contoso.com"}}]},
    {"id": "AAMk2", "subject": "Berlin time", "start": {"dateTime": "2026-12-23T17:30:00.1234567", "timeZone": "Europe/Berlin"},
     "end": {"dateTime": "2026-12-23T18:00:00", "timeZone": "Europe/Berlin"},
     "location": {"displayName": "https://us02web.zoom.us/j/81234567890"}},
    {"id": "AAMk3", "subject": "All day", "isAllDay": True, "start": {"dateTime": "2026-12-24T00:00:00.0000000", "timeZone": "UTC"},
     "end": {"dateTime": "2026-12-25T00:00:00.0000000", "timeZone": "UTC"}},
    {"id": "AAMk4", "subject": "Cancelled", "isCancelled": True, "start": {"dateTime": "2026-12-23T15:00:00", "timeZone": "UTC"},
     "end": {"dateTime": "2026-12-23T16:00:00", "timeZone": "UTC"}},
    {"id": "AAMk5", "subject": "In the body", "start": {"dateTime": "2026-12-24T10:00:00", "timeZone": "UTC"},
     "end": {"dateTime": "2026-12-24T10:30:00", "timeZone": "UTC"},
     "body": {"contentType": "text", "content": "Join: https://meet.google.com/qrs-tuvw-xyz thanks"}},
]


def test_google_mapping():
    evs = [e for e in (google_event(i) for i in GOOGLE_ITEMS) if e]
    assert [e.title for e in evs] == ["Design review", "Zoom with vendor", "Link in the location"]
    d = evs[0]
    assert d.start == datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc) and d.end - d.start == timedelta(minutes=45)
    assert d.url == "https://meet.google.com/abc-defg-hij" and d.app == "google_meet"
    assert d.uid == "g1@google.com"
    assert d.attendees == ["sam@acme.com", "guest@partner.org", "priya@acme.com"]  # resource out, organizer in
    assert d.meta["organizer"] == "priya@acme.com" and d.meta["source"] == "google"
    assert evs[1].app == "zoom" and evs[1].url.startswith("https://acme.zoom.us/j/81234567890")
    assert evs[1].to_dict()["url"] == "https://acme.zoom.us/j/81234567890"  # no password in what we show
    assert evs[2].app == "teams"


def test_graph_mapping():
    evs = [e for e in (graph_event(i) for i in GRAPH_ITEMS) if e]
    assert [e.title for e in evs] == ["Planning", "Berlin time", "In the body"]
    p = evs[0]
    assert p.start == T0 and p.end == T0 + timedelta(hours=1)
    assert p.app == "teams" and p.url.startswith("https://teams.microsoft.com/l/meetup-join/")
    assert p.attendees == ["sam@contoso.com", "ola@contoso.com"]
    assert p.meta == {"source": "microsoft", "organizer": "ola@contoso.com", "event_id": "AAMk1"}
    assert p.uid == "040000008200E00074C5B7101A82E008"
    b = evs[1]
    assert b.start == datetime(2026, 12, 23, 16, 30, 0, 123456, tzinfo=timezone.utc)  # 17:30 Berlin
    assert b.app == "zoom"
    assert evs[2].url == "https://meet.google.com/qrs-tuvw-xyz"


class FakeAccount:
    def __init__(self, provider="google", token="tok"):
        self.provider, self.token, self.syncs = provider, token, []

    def calendar_provider(self):
        return self.provider

    def calendar_token(self, now=None):
        return (self.provider, self.token) if self.token else None

    def record_sync(self, ok, error=None):
        self.syncs.append((ok, error))


def transport(calls, handler=None):
    def default(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.host == "www.googleapis.com":
            if request.url.params.get("pageToken") == "p2":
                return httpx.Response(200, json={"items": GOOGLE_ITEMS[2:]})
            return httpx.Response(200, json={"items": GOOGLE_ITEMS[:2], "nextPageToken": "p2"})
        if request.url.host == "graph.microsoft.com":
            if "skiptoken" in str(request.url):
                return httpx.Response(200, json={"value": GRAPH_ITEMS[2:],
                                                 "@odata.nextLink": "https://evil.example/steal?x=1"})
            return httpx.Response(200, json={"value": GRAPH_ITEMS[:2],
                                             "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=abc"})
        return httpx.Response(404)
    return httpx.MockTransport(handler or default)


async def test_google_fetch_requests_and_pages():
    calls: list[httpx.Request] = []
    acc = FakeAccount("google")
    src = ProviderCalendar(acc, transport=transport(calls), clock=lambda: T0)
    evs = await src.fetch()
    assert [e.title for e in evs] == ["Design review", "Zoom with vendor", "Link in the location"]
    first = calls[0]
    assert str(first.url).startswith(GOOGLE_EVENTS)
    assert first.headers["authorization"] == "Bearer tok"
    q = first.url.params
    assert q["singleEvents"] == "true" and q["orderBy"] == "startTime"
    assert q["timeMin"] == "2026-12-22T15:00:00Z" and q["timeMax"] == "2026-12-25T15:00:00Z"
    assert len(calls) == 2 and acc.syncs == [(True, None)]
    await src.aclose()


async def test_graph_fetch_follows_only_graph_links():
    calls: list[httpx.Request] = []
    acc = FakeAccount("microsoft")
    src = ProviderCalendar(acc, transport=transport(calls), clock=lambda: T0)
    evs = await src.fetch()
    assert [e.title for e in evs] == ["Planning", "Berlin time", "In the body"]
    assert [c.url.host for c in calls] == ["graph.microsoft.com", "graph.microsoft.com"]  # never evil.example
    assert 'outlook.timezone="UTC"' in calls[0].headers["prefer"]
    assert calls[0].url.params["startDateTime"] == "2026-12-22T15:00:00Z"
    await src.aclose()


async def test_errors_are_reported_in_plain_words():
    acc = FakeAccount("google")
    src = ProviderCalendar(acc, transport=transport([], lambda r: httpx.Response(401, json={"error": "invalid"})), clock=lambda: T0)
    assert await src.fetch() == []
    assert acc.syncs[-1] == (False, NEEDS_PERMISSION)

    def boom(_r):
        raise httpx.ConnectError("down")
    src = ProviderCalendar(acc, transport=httpx.MockTransport(boom), clock=lambda: T0)
    assert await src.fetch() == []
    assert acc.syncs[-1] == (False, UNREACHABLE)
    # the token expired: nothing is fetched
    acc.token = None
    calls: list = []
    src = ProviderCalendar(acc, transport=transport(calls), clock=lambda: T0)
    assert await src.fetch() == [] and calls == []
    assert acc.syncs[-1] == (False, NEEDS_PERMISSION)


def ics_transport():
    return httpx.MockTransport(lambda r: httpx.Response(200, content=ICS, headers={"content-type": "text/calendar"}))


async def test_watcher_merges_account_and_ics_events(tmp_path):
    acc = AccountService(Database(f"sqlite:///{tmp_path / 'a.db'}"), EventBus(), clock=lambda: T0)
    acc.set({"provider": "google", "sub": "1"}, {"provider": "google", "access_token": "t", "expires_at": T0 + timedelta(hours=1)})
    w = CalendarWatcher(lambda: ["https://calendar.example/c.ics"], transport=ics_transport(), clock=lambda: T0)
    w.add_source(ProviderCalendar(acc, transport=transport([]), clock=lambda: T0))
    await w.refresh()
    titles = [e.title for e in w.events]
    assert "Design review" in titles and "Weekly sync" in titles
    # GET /api/account reports the sync
    st = acc.calendar_status(T0)
    assert st["connected"] is True and st["last_sync"] and st["error"] is None
    # the same event from both sources is kept once
    dup = google_event({**GOOGLE_ITEMS[0]})
    w2 = CalendarWatcher(lambda: [], clock=lambda: T0)

    class Twice:
        def active(self):
            return True

        async def fetch(self, now):
            return [dup, google_event({**GOOGLE_ITEMS[0]})]

        async def aclose(self):
            pass
    w2.add_source(Twice())
    await w2.refresh()
    assert len(w2.events) == 1
    await w.aclose()
    await w2.aclose()


async def test_watcher_runs_with_only_an_account_calendar(tmp_path):
    acc = AccountService(Database(f"sqlite:///{tmp_path / 'a.db'}"), EventBus())
    calls: list = []
    now = datetime.now(timezone.utc)
    w = CalendarWatcher(lambda: [], check_s=3600, clock=lambda: now)
    src = ProviderCalendar(acc, transport=transport(calls), clock=lambda: now)
    w.add_source(src)
    acc.on_calendar_change(w.request_refresh)
    seen: list = []

    async def on_event(ev):
        seen.append(ev)
    task = asyncio.create_task(w.run(on_event))
    await asyncio.sleep(0.05)
    assert calls == [] and w.events == []  # no calendar connected yet
    acc.set({"provider": "google", "sub": "1"}, {"provider": "google", "access_token": "t", "expires_at": now + timedelta(hours=1)})
    for _ in range(100):  # the change wakes the watcher at once (it would otherwise wait an hour)
        if w.events:
            break
        await asyncio.sleep(0.02)
    assert [e.title for e in w.events][:1] == ["Design review"]
    acc.clear()
    for _ in range(100):
        if not w.events:
            break
        await asyncio.sleep(0.02)
    assert w.events == []
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    await w.aclose()

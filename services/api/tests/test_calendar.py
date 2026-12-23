"""Calendar (ICS) parsing and the calendar watcher."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest

from app.companion.calendar import CalendarWatcher, app_for_url, find_meeting_link, meeting_key, parse_ics

ICS = (Path(__file__).parent / "fixtures" / "calendar.ics").read_bytes()
T0 = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)


def by_title(events):
    out: dict[str, list] = {}
    for ev in events:
        out.setdefault(ev.title, []).append(ev)
    return out


def test_parse_fixture():
    events = parse_ics(ICS, now=T0)
    titles = by_title(events)
    assert "Company holiday" not in titles  # all-day events are not meetings
    assert "Cancelled call" not in titles
    assert "Old daily" not in titles  # its recurrence ended long ago

    sync = titles["Weekly sync"][0]
    assert sync.start == datetime(2026, 12, 23, 15, 2, tzinfo=timezone.utc)
    assert sync.url == "https://meet.google.com/abc-defg-hij" and sync.app == "google_meet"

    teams = titles["Teams planning"][0]
    assert teams.start == T0  # 16:00 Berlin (CET) = 15:00 UTC
    assert teams.app == "teams" and teams.url.startswith("https://teams.microsoft.com/l/meetup-join/")
    assert teams.end - teams.start == timedelta(hours=1)

    zoom = titles["Zoom later"][0]
    assert zoom.app == "zoom" and "81234567890" in zoom.url

    assert titles["Lunch"][0].url is None

    # weekly series: Dec 23's occurrence was moved to 15:10 (RECURRENCE-ID override); Dec 16 is excluded
    design = [ev for ev in events if ev.uid == "design-weekly@example.com"]
    assert [ev.start for ev in design] == [datetime(2026, 12, 23, 15, 10, tzinfo=timezone.utc)]
    assert design[0].title == "Design weekly (moved)"

    standups = titles["Standup"]
    assert [ev.start.day for ev in standups] == [22, 23, 24, 25]
    assert all(ev.end - ev.start == timedelta(minutes=15) for ev in standups)
    assert standups[0].app == "zoom"
    assert events == sorted(events, key=lambda e: e.start)


def test_dec_16_is_excluded_but_dec_9_exists():
    events = parse_ics(ICS, now=datetime(2026, 12, 16, 15, 0, tzinfo=timezone.utc), past=timedelta(days=8),
                       future=timedelta(days=1))
    starts = [ev.start.day for ev in events if ev.uid == "design-weekly@example.com"]
    assert 9 in starts and 16 not in starts


def test_links_and_keys():
    assert find_meeting_link("Notes", "Join: https://meet.google.com/abc-defg-hij.") == "https://meet.google.com/abc-defg-hij"
    assert find_meeting_link("no link here", None) is None
    assert app_for_url("https://acme.webex.com/meet/pr123") == "webex"
    assert app_for_url("https://app.slack.com/huddle/T1/C2") == "slack"
    assert meeting_key("https://meet.google.com/abc-defg-hij?authuser=1") == meeting_key("https://meet.google.com/ABC-DEFG-HIJ")
    assert meeting_key("https://us02web.zoom.us/j/81234567890?pwd=x") == meeting_key("https://zoom.us/wc/join/81234567890")
    a = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_NzQ5YjE4%40thread.v2/0?context=1"
    b = "https://teams.microsoft.com/l/meetup-join/19:meeting_NzQ5YjE4@thread.v2/0"
    assert meeting_key(a) == meeting_key(b)


def feed_transport(calls: list, *, body: bytes = ICS, fail: bool = False):
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if fail or request.url.host == "down.example":
            return httpx.Response(500)
        if request.headers.get("if-none-match") == '"v1"':
            return httpx.Response(304)
        return httpx.Response(200, content=body, headers={"etag": '"v1"', "last-modified": "Tue, 22 Dec 2026 10:00:00 GMT",
                                                          "content-type": "text/calendar"})
    return httpx.MockTransport(handler)


async def test_watcher_fetches_with_etag_and_reports_upcoming():
    calls: list[httpx.Request] = []
    urls = ["https://calendar.example/private-SECRET/basic.ics"]
    now = [T0]
    w = CalendarWatcher(lambda: urls, transport=feed_transport(calls), clock=lambda: now[0], lead_s=180,
                        user_agent="Lumi/1.0")
    await w.refresh()
    assert calls[0].headers["user-agent"] == "Lumi/1.0" and "if-none-match" not in calls[0].headers
    assert len(w.events) > 5
    upcoming = {ev.title for ev in w.upcoming()}
    # starts in 2 min (within the lead), running now (x2); the moved design review starts in 10 min (not yet)
    assert upcoming == {"Weekly sync", "Teams planning", "Standup"}
    now[0] = T0 + timedelta(minutes=8)
    assert "Design weekly (moved)" in {ev.title for ev in w.upcoming()}

    await w.refresh()  # unchanged: 304, events kept
    assert calls[1].headers["if-none-match"] == '"v1"'
    assert calls[1].headers["if-modified-since"] == "Tue, 22 Dec 2026 10:00:00 GMT"
    assert len(w.events) > 5
    st = w.status()
    assert st["calendars"][0]["ok"] and st["calendars"][0]["host"] == "calendar.example"
    assert "SECRET" not in repr(st)  # calendar links are secrets

    # matching reported meetings to calendar events
    now[0] = T0
    assert w.match(url="https://meet.google.com/abc-defg-hij?authuser=0").title == "Weekly sync"
    assert w.match(title="Teams planning | Microsoft Teams").title == "Teams planning"
    assert w.match(url="https://meet.google.com/xyz-xyzx-xyz") is None
    assert w.match(title="Something unrelated") is None
    await w.aclose()


async def test_watcher_keeps_working_when_a_calendar_fails():
    calls: list[httpx.Request] = []
    urls = ["https://down.example/cal.ics", "https://calendar.example/ok.ics"]
    w = CalendarWatcher(lambda: urls, transport=feed_transport(calls), clock=lambda: T0)
    await w.refresh()
    st = w.status()
    assert [c["ok"] for c in st["calendars"]] == [False, True]
    assert "HTTP 500" in st["calendars"][0]["error"]
    assert st["events"] > 5
    await w.aclose()


async def test_watcher_rejects_non_calendars():
    calls: list[httpx.Request] = []
    w = CalendarWatcher(lambda: ["https://calendar.example/x"], transport=feed_transport(calls, body=b"<html>login</html>"),
                        clock=lambda: T0)
    await w.refresh()
    assert w.events == [] and not w.status()["calendars"][0]["ok"]
    await w.aclose()


async def test_run_loop_reports_upcoming_events():
    import asyncio
    calls: list[httpx.Request] = []
    seen = []

    async def on_event(ev):
        seen.append(ev.title)

    w = CalendarWatcher(lambda: ["https://calendar.example/c.ics"], transport=feed_transport(calls), clock=lambda: T0,
                        check_s=0.01, refresh_s=600)
    task = asyncio.create_task(w.run(on_event))
    for _ in range(100):
        await asyncio.sleep(0.01)
        if len(seen) >= 6:
            break
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert {"Weekly sync", "Teams planning", "Standup"} <= set(seen)
    assert len(calls) == 1  # fetched once per refresh period, checked every check_s
    await w.aclose()

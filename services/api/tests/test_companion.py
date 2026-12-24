"""Desktop companion: join policy, detections (dedupe, expiry, persistence), respond flows, WS events."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.companion.calendar import CalendarEvent, CalendarWatcher
from app.companion.policy import evaluate
from app.companion.service import CompanionService
from app.main import create_app
from app.runtime_settings import CompanionSettings

from .fakes import FakeBot, factory
from .test_api import MEET, poll

T0 = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)


# ------------------------------------------------------------------ policy (pure)
@pytest.mark.parametrize("policy,override,on_calendar,expected", [
    ("ask", "inherit", False, "ask"),
    ("ask", "inherit", True, "ask"),
    ("auto", "inherit", False, "join"),
    ("quiet", "inherit", False, "quiet"),
    ("never", "inherit", True, "ignore"),
    ("calendar", "inherit", True, "join"),
    ("calendar", "inherit", False, "ask"),
    # the per-app override wins over the general policy
    ("ask", "auto", False, "join"),
    ("auto", "ask", False, "ask"),
    ("auto", "never", False, "ignore"),
    ("never", "auto", False, "join"),
    ("calendar", "quiet", False, "quiet"),
    ("calendar", "never", True, "ignore"),
    ("quiet", "ask", True, "ask"),
])
def test_policy_matrix(policy, override, on_calendar, expected):
    c = CompanionSettings(join_policy=policy, apps={"zoom": override})
    decision, reason = evaluate(c, "zoom", on_calendar=on_calendar, now=T0)
    assert decision == expected and reason
    # other apps are not affected by the zoom override
    other, _ = evaluate(c, "teams", on_calendar=on_calendar, now=T0)
    base = {"ask": "ask", "auto": "join", "quiet": "quiet", "never": "ignore"}.get(
        policy, "join" if on_calendar else "ask")
    assert other == base


@pytest.mark.parametrize("policy,override", [("auto", "inherit"), ("calendar", "auto"), ("quiet", "quiet")])
def test_snooze_pauses_everything_until_it_expires(policy, override):
    c = CompanionSettings(join_policy=policy, apps={"google_meet": override},
                          snooze_until=(T0 + timedelta(hours=1)).isoformat())
    assert evaluate(c, "google_meet", on_calendar=True, now=T0)[0] == "ignore"
    assert "Paused until" in evaluate(c, "google_meet", now=T0)[1]
    after = T0 + timedelta(hours=1, seconds=1)
    assert evaluate(c, "google_meet", on_calendar=True, now=after)[0] != "ignore"


def test_unknown_app_is_other():
    c = CompanionSettings(join_policy="ask", apps={"other": "auto"})
    assert evaluate(c, "skype", now=T0)[0] == "join"


# ------------------------------------------------------------------ API
@pytest.fixture
def client(services):
    FakeBot.instances.clear()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        yield c


@pytest.fixture
def clock(client):
    now = [T0]
    client.app.state.companion.clock = lambda: now[0]
    return now


def detect(client, **body):
    r = client.post("/api/companion/detections", json={"source": "desktop", **body})
    assert r.status_code == 200, r.text
    return r.json()


def test_settings_section_validates_and_deep_merges(client):
    r = client.put("/api/settings", json={"companion": {"join_policy": "calendar", "apps": {"zoom": "never"},
                                                        "calendar_ics_urls": ["webcal://cal.example.com/me.ics"],
                                                        "snooze_until": "2026-12-24T09:00:00Z"}})
    assert r.status_code == 200, r.text
    c = r.json()["companion"]
    assert c["join_policy"] == "calendar" and c["apps"]["zoom"] == "never" and c["apps"]["teams"] == "inherit"
    assert c["calendar_ics_urls"] == ["https://cal.example.com/me.ics"]
    assert c["snooze_until"] == "2026-12-24T09:00:00+00:00" and c["ask_timeout_s"] == 45
    for bad in ({"join_policy": "sometimes"}, {"apps": {"zoom": "calendar"}}, {"apps": {"skype": "auto"}},
                {"calendar_ics_urls": ["file:///etc/passwd"]}, {"snooze_until": "tomorrow"}, {"ask_timeout_s": 1},
                {"join_mode": "spy"}):
        assert client.put("/api/settings", json={"companion": bad}).status_code == 422, bad
    assert client.get("/api/settings").json()["companion"] == c


def test_detection_ask_dedupe_and_expiry(client, clock):
    d = detect(client, app="google_meet", title="Weekly sync", url=MEET)
    assert d["decision"] == "ask" and d["status"] == "pending" and d["source"] == "desktop"
    assert d["expires_at"] == (T0 + timedelta(seconds=45)).isoformat()
    assert "key" not in d
    # the same meeting again (other URL form, later): the same detection
    clock[0] = T0 + timedelta(minutes=5)
    again = detect(client, app="google_meet", url=MEET + "?authuser=0&hl=en")
    assert again["id"] == d["id"]
    assert [x["id"] for x in client.get("/api/companion/detections").json()] == [d["id"]]
    # no answer within ask_timeout_s: expired, no longer active
    assert client.get("/api/companion/detections", params={"active": "true"}).json() == []
    assert client.get("/api/companion/detections").json()[0]["status"] == "expired"
    # still seen within 10 minutes of the last report: still the same detection (no second prompt)
    clock[0] = T0 + timedelta(minutes=14)
    assert detect(client, app="google_meet", url=MEET)["id"] == d["id"]
    # silence for more than 10 minutes: a new meeting
    clock[0] = T0 + timedelta(minutes=30)
    new = detect(client, app="google_meet", url=MEET)
    assert new["id"] != d["id"] and new["status"] == "pending"


def test_dedupe_by_app_and_title_without_url(client, clock):
    a = detect(client, app="zoom", title="Zoom Meeting")
    b = detect(client, app="zoom", title="zoom   meeting")
    c = detect(client, app="zoom", title="Another call")
    d = detect(client, app="teams", title="Zoom Meeting")
    assert a["id"] == b["id"] and len({a["id"], c["id"], d["id"]}) == 3


def test_ws_events_meeting_detected_and_updated(client, clock):
    with client.websocket_connect("/api/ws?meeting=*") as ws:
        d = detect(client, app="zoom", title="Design review")

        def next_of(kind):
            for _ in range(50):
                ev = ws.receive_json()
                if ev["type"] == kind:
                    return ev
            raise AssertionError(kind)
        ev = next_of("meeting_detected")
        assert ev["data"]["id"] == d["id"] and ev["meeting_id"] == "" and "key" not in ev["data"]
        client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "decline"})
        ev = next_of("detection_updated")
        assert ev["data"]["status"] == "declined"


def test_join_listen_local_creates_a_local_session_on_the_stream_protocol(client, clock, services):
    services.stt.push("unused")
    d = detect(client, app="zoom", title="Planning")
    r = client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "join"})
    assert r.status_code == 200, r.text
    out = r.json()
    m = out["meeting"]
    assert m["mode"] == "local" and m["platform"] == "zoom" and m["status"] == "in_meeting"
    assert m["title"] == "Planning" and m["response_policy"] == "suggest" and m["url"] == ""
    assert out["stream_url"] == f"/api/extension/sessions/{m['id']}/stream"
    assert out["detection"]["status"] == "joined" and out["detection"]["meeting_id"] == m["id"]
    # answering again returns the same session
    again = client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "join"}).json()
    assert again["meeting"]["id"] == m["id"]
    with client.websocket_connect(out["stream_url"]) as ws:
        first = ws.receive_json()
        assert first["type"] == "status" and first["data"]["mode"] == "local"
        ws.send_json({"type": "ask", "question": "What is the capital of France?"})
        for _ in range(100):
            ev = ws.receive_json()
            if ev["type"] == "interaction":
                assert ev["data"]["channel"] == "extension" and "[1]" in ev["data"]["answer"]
                break
        else:
            raise AssertionError("no answer")
        ws.send_bytes(b"\x00\x00" * 1600)  # PCM frames are accepted like the extension's
        ws.send_json({"type": "stop"})
        for _ in range(200):
            ev = ws.receive_json()
            if ev["type"] == "status" and ev["data"]["status"] == "ended":
                break
    assert not FakeBot.instances  # no bot joined the call
    health = client.get("/api/health").json()
    assert health["companion"]["pending"] == 0


def test_quiet_joins_silently(client, clock):
    client.put("/api/settings", json={"companion": {"join_policy": "quiet"}})
    d = detect(client, app="teams", title="All hands")
    assert d["decision"] == "quiet" and d["status"] == "pending"
    m = client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "join"}).json()["meeting"]
    assert m["mode"] == "local" and m["response_policy"] == "silent"
    client.post(f"/api/meetings/{m['id']}/stop")


def test_participant_bot_flows(client, clock):
    # no link: a clear error
    d = detect(client, app="google_meet", title="No link")
    r = client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "join", "mode": "participant_bot"})
    assert r.status_code == 422 and "meeting link" in r.json()["detail"]
    # a Webex link: participant mode is Meet/Teams/Zoom only (v4 added Zoom)
    z = detect(client, app="webex", url="https://acme.webex.com/meet/jane")
    r = client.post(f"/api/companion/detections/{z['id']}/respond", json={"action": "join", "mode": "participant_bot"})
    assert r.status_code == 422 and "Google Meet, Microsoft Teams and Zoom" in r.json()["detail"]
    # a Meet link: the visible participant (bot) joins
    m = detect(client, app="google_meet", url=MEET, title="Sync")
    r = client.post(f"/api/companion/detections/{m['id']}/respond", json={"action": "join", "mode": "participant_bot"})
    assert r.status_code == 200, r.text
    meeting = r.json()["meeting"]
    assert meeting["mode"] == "bot" and "stream_url" not in r.json()
    assert poll(lambda: len(FakeBot.instances) == 1)
    client.post(f"/api/meetings/{meeting['id']}/stop")


def test_auto_with_participant_bot_joins_by_itself(client, clock):
    client.put("/api/settings", json={"companion": {"join_policy": "auto", "join_mode": "participant_bot"}})
    d = detect(client, app="google_meet", url=MEET)
    assert d["decision"] == "join" and d["status"] == "joined" and d["mode"] == "participant_bot"
    assert poll(lambda: len(FakeBot.instances) == 1)
    client.post(f"/api/meetings/{d['meeting_id']}/stop")
    # without a link it waits for the desktop app (which can listen locally)
    z = detect(client, app="zoom", title="Zoom call")
    assert z["decision"] == "join" and z["status"] == "pending"


def test_always_and_never_app_update_settings(client, clock):
    d = detect(client, app="webex", title="Vendor call")
    out = client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "always_app"}).json()
    assert out["detection"]["status"] == "joined" and out["meeting"]["platform"] == "webex"
    assert client.get("/api/settings").json()["companion"]["apps"]["webex"] == "auto"
    client.post(f"/api/meetings/{out['meeting']['id']}/stop")
    assert detect(client, app="webex", title="Next vendor call")["decision"] == "join"

    s = detect(client, app="slack", title="Huddle")
    out = client.post(f"/api/companion/detections/{s['id']}/respond", json={"action": "never_app"}).json()
    assert out["detection"]["status"] == "declined" and "meeting" not in out
    assert client.get("/api/settings").json()["companion"]["apps"]["slack"] == "never"
    later = detect(client, app="slack", title="Another huddle")
    assert later["decision"] == "ignore" and later["status"] == "ignored"
    active = client.get("/api/companion/detections", params={"active": True}).json()
    assert [a["app"] for a in active] == ["webex"]  # the auto-join waiting for the desktop app; no slack


def test_snooze_sets_snooze_until_and_expires(client, clock):
    d = detect(client, app="teams", title="Standup")
    out = client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "snooze", "snooze_minutes": 90}).json()
    assert out["detection"]["status"] == "declined"
    until = client.get("/api/settings").json()["companion"]["snooze_until"]
    assert until == (T0 + timedelta(minutes=90)).isoformat()
    clock[0] = T0 + timedelta(minutes=30)
    assert detect(client, app="zoom", title="Something")["decision"] == "ignore"
    clock[0] = T0 + timedelta(minutes=91)
    assert detect(client, app="zoom", title="Something else")["decision"] == "ask"
    # default snooze: one hour
    d2 = detect(client, app="google_meet", url=MEET)
    client.post(f"/api/companion/detections/{d2['id']}/respond", json={"action": "snooze"})
    assert client.get("/api/settings").json()["companion"]["snooze_until"] == (clock[0] + timedelta(hours=1)).isoformat()


def test_respond_validation(client, clock):
    assert client.post("/api/companion/detections/nope/respond", json={"action": "join"}).status_code == 404
    d = detect(client, app="zoom")
    assert client.post(f"/api/companion/detections/{d['id']}/respond", json={"action": "dance"}).status_code == 422
    assert client.post(f"/api/companion/detections/{d['id']}/respond",
                       json={"action": "snooze", "snooze_minutes": 0}).status_code == 422
    assert client.post("/api/companion/detections", json={"app": "zoom", "url": "javascript:alert(1)"}).status_code == 422
    assert client.post("/api/companion/detections", json={"app": "myspace"}).status_code == 422


def test_calendar_policy_uses_calendar_membership(client, clock):
    client.put("/api/settings", json={"companion": {"join_policy": "calendar"}})
    cal: CalendarWatcher = client.app.state.companion.calendar
    cal.events = [CalendarEvent(uid="1", title="Roadmap review", start=T0 - timedelta(minutes=2),
                                end=T0 + timedelta(minutes=30), url=MEET, app="google_meet")]
    on_cal = detect(client, app="google_meet", url=MEET)
    assert on_cal["decision"] == "join" and on_cal["on_calendar"] is True
    by_title = detect(client, app="zoom", title="Roadmap Review - Zoom")
    assert by_title["decision"] == "join"
    off_cal = detect(client, app="teams", title="Random call")
    assert off_cal["decision"] == "ask" and off_cal["on_calendar"] is False


async def test_calendar_events_become_detections(services):
    from app.services.manager import SessionManager
    mgr = SessionManager(services, factory())
    now = [T0]
    cal = CalendarWatcher(lambda: [], clock=lambda: now[0])
    svc = CompanionService(services, mgr, cal, clock=lambda: now[0])
    ev = CalendarEvent(uid="x", title="Board meeting", start=T0 + timedelta(minutes=2), end=T0 + timedelta(hours=1),
                       url=MEET, app="google_meet")
    await svc.on_calendar_event(ev)
    await svc.on_calendar_event(ev)  # every minute while it is upcoming: still one detection
    items = svc.list()
    assert len(items) == 1 and items[0]["source"] == "calendar" and items[0]["on_calendar"] is True
    assert items[0]["decision"] == "ask" and items[0]["started_at"] == ev.start.isoformat()
    # persisted: a restarted backend still knows it (and keeps deduplicating)
    again = CompanionService(services, mgr, cal, clock=lambda: now[0])
    assert [d["id"] for d in again.list()] == [items[0]["id"]]
    await again.on_calendar_event(ev)
    assert len(again.list()) == 1
    await cal.aclose()

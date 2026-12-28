"""v4 accounts: /api/account, owner identity, the WS ``account`` event and "Delete all my data"."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.account import AccountService
from app.main import create_app

from .fakes import factory

T0 = datetime(2026, 12, 24, 15, 0, tzinfo=timezone.utc)
SECRET = "ya29.secret-calendar-token"


@pytest.fixture
def client(services):
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        yield c


def ident(**kw):
    return {"provider": "google", "sub": "1234", "email": "Priya@Example.com", "name": "Priya Shah",
            "picture": "https://lh3.googleusercontent.com/a/p.png", **kw}


def cal(minutes=60, provider="google"):
    return {"provider": provider, "access_token": SECRET,
            "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()}


def test_put_get_delete_and_no_tokens_anywhere(client, services):
    assert client.get("/api/account").json() == {"account": None, "calendar": {"connected": False, "provider": None,
                                                                               "last_sync": None, "error": None}}
    r = client.put("/api/account", json=ident(calendar=cal()))
    assert r.status_code == 200, r.text
    assert r.json()["account"] == {k: v for k, v in ident().items()}
    got = client.get("/api/account").json()
    assert got["account"]["email"] == "Priya@Example.com"
    assert got["calendar"]["connected"] is True and got["calendar"]["provider"] == "google"
    assert SECRET not in json.dumps(got)
    # identity is stored, the token is not
    stored = services.db.get_settings()["account"]
    assert stored["sub"] == "1234" and SECRET not in json.dumps(stored)
    assert services.account.owner() == ("Priya Shah", "priya@example.com")
    assert services.account.owner_name == "Priya Shah" and services.account.owner_email == "priya@example.com"
    assert services.account.calendar_token() == ("google", SECRET)

    assert client.delete("/api/account").status_code == 204
    assert client.get("/api/account").json()["account"] is None
    assert services.account.owner() is None and services.account.owner_name == ""
    assert services.account.calendar_token() is None


def test_identity_survives_a_restart(services):
    services.account.set(ident(), None)
    again = AccountService(services.db)
    assert again.current()["sub"] == "1234"
    assert again.calendar_token() is None  # tokens live in memory only
    services.account.clear()
    assert AccountService(services.db).current() is None


def test_validation(client):
    assert client.put("/api/account", json=ident(provider="gitlab")).status_code == 422
    assert client.put("/api/account", json=ident(sub="")).status_code == 422
    # a calendar for another provider, or for Claude (no calendar)
    assert client.put("/api/account", json=ident(calendar=cal(provider="microsoft"))).status_code == 422
    assert client.put("/api/account", json=ident(provider="claude", calendar=cal())).status_code == 422
    # odd pictures and emails are dropped, not stored
    r = client.put("/api/account", json=ident(picture="javascript:alert(1)", email="not an email"))
    assert r.json()["account"]["picture"] == "" and r.json()["account"]["email"] == ""
    # without a name, the email's first part names the owner
    r = client.put("/api/account", json=ident(name=""))
    assert client.app.state.services.account.owner() == ("Priya", "priya@example.com")


def test_expired_calendar_token_is_not_used(services):
    services.account.set(ident(), {"provider": "google", "access_token": SECRET, "expires_at": T0})
    assert services.account.calendar_token(T0 - timedelta(minutes=5)) == ("google", SECRET)
    assert services.account.calendar_token(T0 - timedelta(seconds=10)) is None  # inside the margin
    st = services.account.calendar_status(T0 + timedelta(minutes=1))
    assert st["connected"] is False and st["provider"] == "google" and "Open Lumi" in st["error"]


def test_ws_account_event_and_calendar_listener(services):
    q = services.bus.subscribe("*")
    calls = []
    services.account.on_calendar_change(lambda: calls.append(1))
    services.account.set(ident(), None)
    ev = q.get_nowait()
    assert ev["type"] == "account" and ev["data"] == {"account": ident()}
    assert calls == [1]  # a new person: the calendar is read again
    # pushing the same identity again (token refresh) publishes nothing new
    services.account.set(ident(), {"provider": "google", "access_token": "a", "expires_at": datetime.now(timezone.utc) + timedelta(hours=1)})
    assert q.empty()
    assert calls == [1, 1]  # the calendar token appeared
    services.account.set(ident(), {"provider": "google", "access_token": "b", "expires_at": datetime.now(timezone.utc) + timedelta(hours=1)})
    assert calls == [1, 1]  # a refreshed token changes nothing
    services.account.clear()
    ev = q.get_nowait()
    assert ev["type"] == "account" and ev["data"] == {"account": None}
    assert "access_token" not in json.dumps(ev)


def test_owner_reader_of_the_intelligence_workstream(services):
    owner_mod = pytest.importorskip("app.services.owner")
    assert owner_mod.current_owner(services) is None
    services.account.set(ident(), None)
    o = owner_mod.current_owner(services)
    assert o is not None and o.name == "Priya Shah" and o.email == "priya@example.com"


def test_delete_all_data(client, services, settings):
    m = services.db.create_meeting(title="Weekly sync", url="https://meet.google.com/abc-defg-hij", platform="google_meet",
                                   bot_name="Lumi")
    services.db.add_segment(m.id, offset_s=0.0, duration_s=1.0, speaker="Priya", text="hello")
    assert client.put("/api/settings", json={"assistant": {"bot_name": "Nova"}}).status_code == 200
    client.put("/api/account", json=ident(calendar=cal()))
    models = settings.data_dir / "models"
    models.mkdir(parents=True, exist_ok=True)
    (models / "model.gguf").write_bytes(b"x")
    whisper = settings.data_dir / "whisper"
    whisper.mkdir(parents=True, exist_ok=True)
    (whisper / "w.bin").write_bytes(b"x")

    r = client.post("/api/account/delete-all-data")
    assert r.status_code == 204, r.text
    assert services.db.get_meeting(m.id) is None
    assert services.db.list_meetings() == []
    assert client.get("/api/settings").json()["assistant"]["bot_name"] == "Lumi"
    assert client.get("/api/account").json()["account"] is None
    assert (models / "model.gguf").exists() and (whisper / "w.bin").exists(), "models are kept by default"

    r = client.post("/api/account/delete-all-data", json={"models": True})
    assert r.status_code == 204
    assert not models.exists() and not whisper.exists()
    assert settings.data_dir.exists(), "only the downloads go, never the data folder itself"


def test_delete_all_data_stops_running_meetings(client, services):
    from .test_api import MEET, poll
    r = client.post("/api/meetings", json={"url": MEET})
    assert r.status_code == 201, r.text
    mid = r.json()["id"]
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    assert client.post("/api/account/delete-all-data", json={}).status_code == 204
    assert not client.app.state.manager.sessions
    assert client.get(f"/api/meetings/{mid}").status_code == 404


def test_account_needs_the_full_token(services, settings):
    settings.api_token = "full-token"
    if hasattr(settings, "extension_token"):
        settings.extension_token = "ext-token"
    services.auth = type(services.auth)(settings)
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        assert c.get("/api/account").status_code == 401
        assert c.post("/api/account/delete-all-data").status_code == 401
        assert c.get("/api/account", headers={"Authorization": "Bearer full-token"}).status_code == 200
        if hasattr(settings, "extension_token"):
            ext = {"Authorization": "Bearer ext-token"}
            assert c.get("/api/health", headers=ext).status_code == 200
            assert c.get("/api/account", headers=ext).status_code == 401
            assert c.put("/api/account", headers=ext, json=ident()).status_code == 401
            assert c.post("/api/account/delete-all-data", headers=ext).status_code == 401


def test_github_identity_without_a_calendar(client, services):
    gh = {"provider": "github", "sub": "583231", "email": "priya@example.com", "name": "Priya Shah",
          "picture": "https://avatars.githubusercontent.com/u/583231?v=4"}
    r = client.put("/api/account", json=gh)
    assert r.status_code == 200, r.text
    assert client.get("/api/account").json()["account"] == gh
    assert services.account.owner() == ("Priya Shah", "priya@example.com")
    assert services.account.calendar_token() is None
    # GitHub has no calendar: a calendar for it is refused
    assert client.put("/api/account", json={**gh, "calendar": cal(provider="github")}).status_code == 422
    # and survives a restart like the others
    again = AccountService(services.db)
    assert again.current() == gh

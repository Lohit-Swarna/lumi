"""Opt-in crash reports (app/support/crash.py, /api/support): recorded locally, scrubbed, never sent by Lumi."""
from __future__ import annotations

import json
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi import APIRouter
from fastapi.testclient import TestClient

from app.main import create_app
from app.support import crash
from app.support.redact import scrub, short_path

from .fakes import FakeBot, factory


def _boom(secret_text: str) -> None:
    raise ValueError(f"what Asha said in the meeting: {secret_text}")


def _exc(secret_text: str = "the Q3 numbers are bad") -> BaseException:
    try:
        _boom(secret_text)
    except ValueError as e:
        return e
    raise AssertionError


# ------------------------------------------------------------------ scrubbing
def test_scrub_removes_personal_details():
    text = ("open /home/asha/notes.txt, C:\\Users\\Asha\\AppData\\x, /Users/asha.k/Library "
            "mail asha@example.com https://meet.google.com/abc-defg-hij?authuser=1 token=abcd1234 "
            "Bearer eyJhbGciOiJIUzI1NiJ9.abc 192.168.1.20:8080 key 9f86d081884c7d659a2feaa0c55ad015")
    out = scrub(text, homes=[], users=["asha"])
    for leak in ("asha", "Asha", "example.com", "meet.google", "abcd1234", "eyJhbGci", "192.168", "9f86d081"):
        assert leak not in out, (leak, out)
    assert "/home/<user>/notes.txt" in out and "<email>" in out and "<link>" in out


def test_scrub_keeps_code_names():
    line = "app/services/session.py:120 in _handle_websocket_disconnect_gracefully"
    assert scrub(line, homes=[], users=[]) == line
    assert scrub("uvicorn/protocols/http/httptools_impl.py:411 in run_asgi", homes=[], users=[]).endswith("run_asgi")


def test_scrub_home_folder():
    assert scrub("/srv/people/rohan/lumi/app/x.py", homes=["/srv/people/rohan"], users=[]) == "~/lumi/app/x.py"


def test_short_path():
    assert short_path("/opt/Lumi/_internal/site-packages/httpx/_client.py") == "httpx/_client.py"
    assert short_path("C:\\Program Files\\Lumi\\app\\main.py") == "app/main.py"
    assert short_path("/home/a/code/lumi/services/api/app/api/routes.py") == "app/api/routes.py"
    assert short_path("/tmp/elsewhere/thing.py") == "thing.py"
    assert short_path("<frozen runpy>") == "<frozen runpy>"


# ------------------------------------------------------------------ the store
@pytest.fixture
def store(tmp_path: Path) -> crash.CrashStore:
    return crash.CrashStore(tmp_path / "crash-reports", engine_version="2.0.0", app_version="1.0.0")


def test_exception_report_has_code_locations_and_no_message(store):
    r = store.record_exception(_exc(), during="POST /api/meetings/{meeting_id}/ask")
    assert r is not None
    raw = (store.dir / f"{r['id']}.json").read_text()
    assert "Q3" not in raw and "Asha" not in raw and "meeting:" not in raw
    assert r["error_type"] == "ValueError" and r["message"] == ""
    assert r["where"].startswith("test_crash_reports.py:") and r["where"].endswith("in _boom")
    assert r["during"] == "POST /api/meetings/{meeting_id}/ask"
    assert r["app_version"] == "1.0.0" and r["os"] and r["state"] == "new"


def test_same_crash_is_counted_not_repeated(store):
    a = store.record_exception(_exc())
    b = store.record_exception(_exc("other words"))
    assert a["id"] == b["id"] and b["count"] == 2
    assert len(store.list()) == 1


def test_off_records_nothing_and_deletes_what_was_kept(tmp_path):
    pref = {"v": "not_asked"}
    s = crash.CrashStore(tmp_path, engine_version="2", enabled=lambda: pref["v"] != "off")
    assert s.record_exception(_exc()) is not None
    pref["v"] = "off"
    assert s.record_exception(RuntimeError("x")) is None
    assert s.list() == []
    assert list(tmp_path.glob("*.json")) == []
    s.sync()
    assert (tmp_path / crash.OFF_MARKER).exists()
    pref["v"] = "on"
    s.sync()
    assert not (tmp_path / crash.OFF_MARKER).exists()


def test_keeps_at_most_20_and_drops_old_ones(store):
    for i in range(25):
        try:
            raise type(f"Err{i}", (Exception,), {})()
        except Exception as e:  # noqa: BLE001
            store.record_exception(e)
    assert len(store.list()) == crash.MAX_REPORTS
    old = store.list()[0]
    old["created_at"] = (datetime.now(timezone.utc) - timedelta(days=40)).strftime("%Y-%m-%dT%H:%M:%SZ")
    (store.dir / f"{old['id']}.json").write_text(json.dumps(old))
    assert old["id"] not in [r["id"] for r in store.list()]


def test_desktop_reports_are_cleaned_and_unknown_fields_dropped(store):
    store.dir.mkdir(parents=True)
    rid = "20270102T090000Z-desktop-abc123"
    (store.dir / f"{rid}.json").write_text(json.dumps({
        "schema": 1, "id": rid, "created_at": "2099-01-01T00:00:00Z", "source": "desktop", "kind": "panic",
        "message": "could not open /Users/asha/x for asha@example.com", "stack": ["src/lib.rs:10"],
        "transcript": "should never be shown", "app_version": "1.0.0"}))
    (store.dir / "../evil.json").write_text("{}")
    (store.dir / "not-matching.json").write_text(json.dumps({"id": "other"}))
    [r] = store.list()
    assert "transcript" not in r and "asha" not in r["message"].lower()
    assert r["source"] == "desktop" and r["kind"] == "panic"


def test_state_and_delete(store):
    r = store.record_exception(_exc())
    assert store.set_state(r["id"], "sent")["state"] == "sent"
    with pytest.raises(ValueError):
        store.set_state(r["id"], "posted-everywhere")
    assert store.get("../../etc/passwd") is None
    assert store.delete(r["id"]) and not store.delete(r["id"])


@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")
def test_thread_hook_records(store):
    undo = crash.install_hooks(store)
    try:
        t = threading.Thread(target=lambda: _boom("secret"), name="worker")
        t.start()
        t.join()
    finally:
        undo()
    [r] = store.list()
    assert r["thread"] == "worker" and r["error_type"] == "ValueError"


FAULT_LOG = '''Fatal Python error: Segmentation fault

Current thread 0x00007f1 (most recent call first):
  File "/home/asha/Lumi/_internal/site-packages/ctranslate2/models.py", line 88 in generate
  File "/home/asha/Lumi/_internal/app/speech/stt.py", line 140 in transcribe
  File "/home/asha/Lumi/_internal/app/services/session.py", line 77 in _run

Thread 0x00007f2 (most recent call first):
  File "/home/asha/Lumi/_internal/app/other.py", line 5 in idle

Extension modules: numpy.core (total: 1)
'''


def test_fault_log_becomes_a_report(store):
    title, frames = crash.parse_fault_log(FAULT_LOG)
    assert title == "Segmentation fault"
    assert frames == ["app/services/session.py:77 in _run", "app/speech/stt.py:140 in transcribe",
                      "ctranslate2/models.py:88 in generate"]
    store.dir.mkdir(parents=True)
    (store.dir / crash.FAULT_FILE).write_text(FAULT_LOG)
    r = store.collect_fault_log()
    assert r["kind"] == "native" and r["where"] == "ctranslate2/models.py:88 in generate"
    assert not (store.dir / crash.FAULT_FILE).exists()
    assert crash.parse_fault_log("") is None


def test_render_and_issue_link(store):
    r = crash.clean(store.record_exception(_exc(), during="GET /api/health"))
    text = crash.render(r)
    assert "ValueError" in text and "No meeting content" in text and "While: GET /api/health" in text
    url, whole = crash.issue_url(r, "Lohit-Swarna/lumi")
    q = parse_qs(urlparse(url).query)
    assert url.startswith("https://github.com/Lohit-Swarna/lumi/issues/new?")
    assert q["template"] == ["crash_report.yml"] and q["report"] == [text] and whole
    # a very deep stack is shortened to fit GitHub's link limit
    r["stack"] = [f"app/very/deep/module_{i}.py:{i} in function_number_{i}" for i in range(31)]
    url, whole = crash.issue_url(r, "Lohit-Swarna/lumi")
    assert len(url) <= crash.ISSUE_URL_LIMIT or not whole
    assert "app/very/deep/module_30.py" in parse_qs(urlparse(url).query)["report"][0]


# ------------------------------------------------------------------ the API
@pytest.fixture
def app_and_client(services):
    FakeBot.instances.clear()
    app = create_app(services=services, bot_factory=factory())
    boom = APIRouter()

    @boom.post("/api/_test/boom/{meeting_id}")
    async def explode(meeting_id: str):
        _boom(meeting_id)

    app.include_router(boom)
    with TestClient(app, raise_server_exceptions=False) as c:
        yield app, c


def test_api_request_crash_is_recorded_and_asked_once(app_and_client, services):
    app, client = app_and_client
    assert client.get("/api/support/crash-reports").json() == {"preference": "not_asked", "ask": False,
                                                                "offer": False, "reports": []}
    assert client.post("/api/_test/boom/m-123-private").status_code == 500
    body = client.get("/api/support/crash-reports").json()
    assert body["ask"] is True and body["offer"] is False
    [item] = body["reports"]
    assert item["during"] == "POST /api/_test/boom/{meeting_id}" and "m-123" not in json.dumps(body)
    assert item["summary"].startswith("Lumi's engine ran into an error")

    detail = client.get(f"/api/support/crash-reports/{item['id']}").json()
    assert detail["text"] == crash.render(crash.clean(item)) or "ValueError" in detail["text"]
    assert detail["issue_url"].startswith("https://github.com/Lohit-Swarna/lumi/issues/new?")

    # the person says yes once: from now on each report is offered, never sent
    client.put("/api/settings", json={"privacy": {"crash_reports": "on"}})
    body = client.get("/api/support/crash-reports").json()
    assert body["ask"] is False and body["offer"] is True
    assert client.post(f"/api/support/crash-reports/{item['id']}/state", json={"state": "sent"}).json()["state"] == "sent"
    assert client.get("/api/support/crash-reports").json()["offer"] is False

    # "No": nothing kept
    client.put("/api/settings", json={"privacy": {"crash_reports": "off"}})
    assert client.get("/api/support/crash-reports").json()["reports"] == []
    client.post("/api/_test/boom/again")
    assert client.get("/api/support/crash-reports").json()["reports"] == []


def test_api_delete_and_404(app_and_client):
    _, client = app_and_client
    client.post("/api/_test/boom/x")
    [item] = client.get("/api/support/crash-reports").json()["reports"]
    assert client.get("/api/support/crash-reports/..%2F..%2Fsecret").status_code == 404
    assert client.delete(f"/api/support/crash-reports/{item['id']}").json() == {"deleted": True}
    assert client.delete(f"/api/support/crash-reports/{item['id']}").status_code == 404
    client.post("/api/_test/boom/y")
    assert client.delete("/api/support/crash-reports").json() == {"deleted": 1}


def test_about_and_restart_outside_desktop(app_and_client):
    _, client = app_and_client
    about = client.get("/api/support/about").json()
    assert about["engine_version"] and "bug_report.yml" in about["issue_url"]
    assert client.post("/api/support/restart-engine").status_code == 409


def test_restart_engine_in_desktop(services):
    services.settings.desktop = True
    app = create_app(services=services, bot_factory=factory())
    asked = threading.Event()
    app.state.request_restart = asked.set
    with TestClient(app) as c:
        assert c.post("/api/support/restart-engine").json() == {"restarting": True}
        assert asked.wait(3)


def test_support_routes_need_the_token(services, monkeypatch):
    monkeypatch.setattr(services.settings, "api_token", "s3cret-token")
    services.auth.__init__(services.settings)
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        assert c.get("/api/support/crash-reports").status_code == 401
        assert c.get("/api/support/about").status_code == 401

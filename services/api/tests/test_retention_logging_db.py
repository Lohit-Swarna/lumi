"""Retention, structured logging with redaction, migrations, and the main API flow on PostgreSQL."""
import json
import logging
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.db import Database
from app.llm.fake import FakeLLM
from app.logging_setup import JsonFormatter, RedactFilter, configure_logging
from app.main import create_app
from app.search.reader import PageReader
from app.search.searxng import SearxngClient
from app.services.container import Services
from app.services.events import EventBus
from app.services.retention import purge_expired, retention_loop
from app.speech.stt import FakeSTT
from app.speech.tts import FakeTTS

from .conftest import page_transport, searx_transport
from .fakes import FakeBot, factory
from .test_api import MEET, poll


# ------------------------------------------------------------------ retention
def _meeting(db, mid, days_old):
    db.create_meeting(id=mid, url=MEET, platform="google_meet", bot_name="Lumi", status="ended",
                      created_at=datetime.now(timezone.utc) - timedelta(days=days_old))
    db.add_segment(mid, text="hello")
    db.add_search(meeting_id=mid, query="q", cached=False, latency_ms=1, results=[])


def test_retention_deletes_old_meetings(services):
    db = services.db
    _meeting(db, "old", 40)
    _meeting(db, "new", 2)
    _meeting(db, "live", 90)
    db.add_search(meeting_id=None, query="playground", cached=False, latency_ms=1, results=[],
                  created_at=datetime.now(timezone.utc) - timedelta(days=60))
    assert purge_expired(services) == 0  # retention_days 0 = keep forever
    services.runtime.update({"privacy": {"retention_days": 30}})
    assert purge_expired(services, live={"live"}) == 1
    assert db.get_meeting("old") is None and db.get_meeting("new") and db.get_meeting("live")
    assert db.searches("old") == [] and [s.query for s in db.searches(None)] == ["q", "q"]
    assert any(a.action == "retention" for a in db.activity())


async def test_retention_loop_runs_at_startup(services):
    import asyncio
    _meeting(services.db, "old", 10)
    services.runtime.update({"privacy": {"retention_days": 5}})
    task = asyncio.create_task(retention_loop(services, lambda: [], interval_s=3600))
    for _ in range(100):
        if services.db.get_meeting("old") is None:
            break
        await asyncio.sleep(0.02)
    task.cancel()
    assert services.db.get_meeting("old") is None


# ------------------------------------------------------------------ logging
def test_redaction_and_json_format():
    f = RedactFilter(["supersecretvalue"])
    rec = logging.LogRecord("uvicorn.access", logging.INFO, "", 0,
                            '%s - "GET /api/ws?meeting=*&token=%s HTTP/1.1" 101', ("1.2.3.4", "abc.def"), None)
    f.filter(rec)
    assert "abc.def" not in rec.getMessage() and "token=[redacted]" in rec.getMessage()
    rec2 = logging.LogRecord("x", logging.INFO, "", 0, "Authorization: Bearer xyz123 key=supersecretvalue", None, None)
    f.filter(rec2)
    assert "xyz123" not in rec2.getMessage() and "supersecretvalue" not in rec2.getMessage()
    out = json.loads(JsonFormatter().format(logging.LogRecord("app", logging.WARNING, "", 0, "hi %s", ("there",), None)))
    assert out["message"] == "hi there" and out["level"] == "WARNING" and out["ts"]


def test_configure_json_logging(capsys):
    lg = logging.getLogger("uvicorn.access")
    handler = logging.StreamHandler()
    lg.addHandler(handler)
    try:
        configure_logging("INFO", "json", ["tok3n-value"])
        lg.warning("GET /x?token=tok3n-value")
        line = capsys.readouterr().err.strip().splitlines()[-1]
        data = json.loads(line)
        assert data["logger"] == "uvicorn.access" and "tok3n-value" not in line
    finally:
        lg.removeHandler(handler)
        configure_logging("INFO", "text")


# ------------------------------------------------------------------ migrations
def test_upgrades_a_pre_alembic_database(tmp_path):
    """A database created by version 1.0 (create_all, no alembic_version) is upgraded in place."""
    url = f"sqlite:///{tmp_path / 'old.db'}"
    eng = create_engine(url)
    with eng.begin() as c:
        c.execute(text("""CREATE TABLE meetings (id VARCHAR(32) PRIMARY KEY, title VARCHAR(200) NOT NULL, url TEXT NOT NULL,
            platform VARCHAR(20) NOT NULL, bot_name VARCHAR(80) NOT NULL, status VARCHAR(30) NOT NULL,
            status_detail TEXT NOT NULL, language VARCHAR(10) NOT NULL, translate_to VARCHAR(10) NOT NULL,
            voice_replies BOOLEAN NOT NULL, chat_replies BOOLEAN NOT NULL, post_translations BOOLEAN NOT NULL,
            created_at DATETIME NOT NULL, started_at DATETIME, ended_at DATETIME, summary JSON, running_summary TEXT NOT NULL)"""))
        c.execute(text("""CREATE TABLE segments (id INTEGER PRIMARY KEY, meeting_id VARCHAR(32) NOT NULL, created_at DATETIME NOT NULL,
            offset_s FLOAT NOT NULL, duration_s FLOAT NOT NULL, speaker VARCHAR(120) NOT NULL, source VARCHAR(20) NOT NULL,
            text TEXT NOT NULL, language VARCHAR(10) NOT NULL, translation TEXT NOT NULL)"""))
        c.execute(text("""CREATE TABLE interactions (id INTEGER PRIMARY KEY, meeting_id VARCHAR(32) NOT NULL,
            created_at DATETIME NOT NULL, channel VARCHAR(20) NOT NULL, asked_by VARCHAR(120) NOT NULL, question TEXT NOT NULL,
            answer TEXT NOT NULL, sources JSON NOT NULL, used_search BOOLEAN NOT NULL, latency_ms INTEGER NOT NULL)"""))
        c.execute(text("""INSERT INTO meetings VALUES ('m1','Old','https://meet.google.com/abc-defg-hij','google_meet','Lumi',
            'ended','',  '', '', 1, 1, 0, '2025-01-01 10:00:00', NULL, NULL, NULL, '')"""))
        c.execute(text("""INSERT INTO interactions VALUES (1,'m1','2025-01-01 10:01:00','voice','A','q?','a.','[]',0,5)"""))
    db = Database(url)
    tables = set(inspect(db.engine).get_table_names())
    assert {"alembic_version", "searches", "activity", "settings", "memory_chunks"} <= tables
    m = db.get_meeting("m1").to_dict()
    assert m["mode"] == "bot" and m["response_policy"] == "auto" and m["participants"] == []
    it = db.interactions("m1")[0].to_dict()
    assert it["status"] == "answered" and it["grounded"] is False
    Database(url)  # idempotent
    with db.engine.connect() as c:
        assert c.execute(text("SELECT version_num FROM alembic_version")).scalar() == "0004"


# ------------------------------------------------------------------ PostgreSQL
def test_main_api_flow_on_postgresql(pg_url, settings):
    """The main meeting lifecycle against a real PostgreSQL database (pg8000 driver)."""
    settings.database_url = pg_url.replace("postgresql+pg8000://", "postgresql://")  # plain URLs use pg8000
    db = Database(settings.resolved_database_url)
    assert db.dialect == "postgresql"
    svc = Services(settings=settings, db=db, bus=EventBus(), llm=FakeLLM(),
                   search=SearxngClient("http://searx.test", transport=searx_transport()),
                   reader=PageReader(transport=page_transport(), allow_private=True), stt=FakeSTT(), tts=FakeTTS())
    # as the shared `services` fixture does: web search runs without waiting for an approval (v3 tool approvals)
    svc.runtime.update({"tools": {"web_search": "allow"}})
    FakeBot.instances.clear()
    with TestClient(create_app(services=svc, bot_factory=factory())) as c:
        assert c.get("/api/health").json()["db"] == {"ok": True, "dialect": "postgresql", "pgvector": db.pgvector}
        c.put("/api/settings", json={"assistant": {"bot_name": "Lumi"}, "privacy": {"retention_days": 365}})
        svc.stt.push("Hey Lumi, what is the capital of France?")
        mid = c.post("/api/meetings", json={"url": MEET, "response_policy": "suggest"}).json()["id"]
        assert poll(lambda: c.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
        c.portal.call(FakeBot.instances[-1].say_something)
        assert poll(lambda: len(c.get(f"/api/meetings/{mid}").json()["interactions"]) == 1)
        iid = c.get(f"/api/meetings/{mid}").json()["interactions"][0]["id"]
        assert c.post(f"/api/meetings/{mid}/interactions/{iid}/approve", json={"chat": True}).json()["status"] == "approved"
        for i in range(25):
            c.portal.call(FakeBot.instances[-1].chat_from, "Sam", f"item {i}: the database migration runs on Saturday")
        c.post(f"/api/meetings/{mid}/stop")
        assert poll(lambda: c.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "ended")
        d = c.get(f"/api/meetings/{mid}").json()
        assert d["meeting"]["summary"]["title"] and d["interactions"][0]["sources"]
        assert c.get("/api/searches").json() and c.get("/api/activity", params={"meeting_id": mid}).json()
        st = c.get("/api/stats").json()
        assert st["meetings_total"] == 1 and st["last_7_days"][-1]["meetings"] == 1
        assert c.get("/api/sources").json()[0]["times_cited"] >= 1
        assert len(db.memory_chunks(mid)) > 0
        assert c.get("/api/settings").json()["privacy"]["retention_days"] == 365
        assert c.delete("/api/data", params={"confirm": "true"}).json() == {"deleted_meetings": 1}
    db.engine.dispose()

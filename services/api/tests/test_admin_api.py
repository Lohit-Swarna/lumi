"""Models, history, stats, memory/data deletion, auth, CORS, health."""
import json
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from app.llm.ollama_admin import OllamaAdmin
from app.main import create_app
from app.security import AuthManager, LoginLimiter

from .fakes import FakeBot, factory
from .test_api import MEET, poll


@pytest.fixture
def client(services):
    FakeBot.instances.clear()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        yield c


def ollama_transport(pull_lines=None, fail_tags=False):
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/tags":
            if fail_tags:
                return httpx.Response(500, text="boom")
            return httpx.Response(200, json={"models": [
                {"name": "qwen3:4b", "size": 2_600_000_000, "modified_at": "2026-12-01T10:00:00Z"},
                {"name": "nomic-embed-text:latest", "size": 274_000_000, "modified_at": "2026-12-01T10:00:00Z"}]})
        if req.url.path == "/api/pull":
            assert json.loads(req.content)["model"] == "llama3.2:3b"
            body = "\n".join(json.dumps(x) for x in (pull_lines or []))
            return httpx.Response(200, text=body)
        return httpx.Response(404)
    return httpx.MockTransport(handler)


# ------------------------------------------------------------------ models
def test_models_list(client, services, tmp_path):
    services.ollama = OllamaAdmin("http://ollama", transport=ollama_transport())
    services.settings.piper_voices_dir = str(tmp_path)
    (tmp_path / "en_US-ljspeech-medium.onnx").write_bytes(b"x")
    (tmp_path / "de_DE-thorsten-medium.onnx").write_bytes(b"x")
    (tmp_path / "notes.txt").write_text("x")
    m = client.get("/api/models").json()
    assert m["llm"]["current"] in ("qwen3-vl:4b-instruct", "qwen3-vl:2b-instruct")
    assert [x["name"] for x in m["llm"]["available"]] == ["qwen3:4b", "nomic-embed-text:latest"]
    assert m["llm"]["available"][0]["size"] == 2_600_000_000 and m["llm"]["available"][0]["modified_at"]
    assert m["embedding"] == {"current": "nomic-embed-text"}
    assert m["whisper"]["current"] == "small" and "large-v3" in m["whisper"]["options"]
    assert m["tts"]["voices"] == ["de_DE-thorsten-medium", "en_US-ljspeech-medium"]


def test_models_list_when_ollama_is_down(client, services):
    services.ollama = OllamaAdmin("http://ollama", transport=ollama_transport(fail_tags=True))
    m = client.get("/api/models").json()
    assert m["llm"]["available"] == [] and "error" in m["llm"]


def test_model_pull_streams_progress_events(client, services):
    lines = [{"status": "pulling manifest"},
             {"status": "pulling abc", "digest": "sha256:abc", "total": 1000, "completed": 0},
             {"status": "pulling abc", "digest": "sha256:abc", "total": 1000, "completed": 1000},
             {"status": "verifying sha256 digest"}, {"status": "success"}]
    services.ollama = OllamaAdmin("http://ollama", transport=ollama_transport(lines))
    with client.websocket_connect("/api/ws?meeting=*") as ws:
        r = client.post("/api/models/pull", json={"name": "llama3.2:3b"})
        assert r.status_code == 202 and r.json() == {"started": True}
        events = []
        while not events or events[-1]["data"]["status"] != "success":
            ev = ws.receive_json()
            if ev["type"] == "model_pull":
                events.append(ev)
    statuses = [e["data"]["status"] for e in events]
    assert statuses[0] == "starting" and "pulling manifest" in statuses and statuses[-1] == "success"
    assert any(e["data"]["total"] == 1000 for e in events)
    assert set(events[-1]["data"]) >= {"name", "status", "completed", "total"}
    assert client.post("/api/models/pull", json={"name": "bad name; rm -rf"}).status_code == 422


def test_model_pull_error_is_reported(client, services):
    def handler(req):
        return httpx.Response(200, text=json.dumps({"error": "pull model manifest: file does not exist"}))
    services.ollama = OllamaAdmin("http://ollama", transport=httpx.MockTransport(handler))
    with client.websocket_connect("/api/ws?meeting=*") as ws:
        client.post("/api/models/pull", json={"name": "nope:1b"})
        ev = ws.receive_json()
        while ev["type"] != "model_pull" or ev["data"]["status"] != "error":
            ev = ws.receive_json()
    assert "does not exist" in ev["data"]["error"]


# ------------------------------------------------------------------ history, stats, sources
def test_stats_sources_memory_and_data_deletion(client, services):
    services.stt.push("Hey Lumi, what is the capital of France?")
    mid = client.post("/api/meetings", json={"url": MEET}).json()["id"]
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    client.portal.call(FakeBot.instances[-1].say_something)
    assert poll(lambda: len(client.get(f"/api/meetings/{mid}").json()["interactions"]) == 1)
    for i in range(30):  # enough transcript for semantic memory (fake embedder in test mode)
        client.portal.call(FakeBot.instances[-1].chat_from, "Sam", f"note {i}: the launch checklist item number {i}")
    assert poll(lambda: len(services.db.memory_chunks(mid)) > 0)
    client.post(f"/api/meetings/{mid}/stop")
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "ended")
    assert client.post(f"/api/meetings/{mid}/ask", json={"question": "what is the capital of France?"}).status_code == 200

    st = client.get("/api/stats").json()
    assert st["meetings_total"] == 1 and st["meetings_live"] == 0 and st["questions_answered"] == 2
    assert st["searches"] >= 1 and st["minutes_transcribed"] > 0 and st["avg_answer_latency_ms"] >= 0
    assert len(st["last_7_days"]) == 7 and st["last_7_days"][-1]["meetings"] == 1
    assert st["last_7_days"][-1]["questions"] == 2

    src = client.get("/api/sources").json()
    assert src[0]["url"] == "https://example.org/paris" and src[0]["times_cited"] == 2
    assert src[0]["meetings"] == [mid] and src[0]["last_cited_at"] and src[0]["domain"] == "example.org"
    assert client.get("/api/sources", params={"meeting_id": "other"}).json() == []
    searches = client.get("/api/searches", params={"meeting_id": mid}).json()
    assert searches and all(s["meeting_id"] == mid for s in searches)

    # forget memory: notes + embeddings go, transcript stays
    services.db.update_meeting(mid, running_summary="some notes")
    n_segments = len(client.get(f"/api/meetings/{mid}").json()["segments"])
    assert client.delete(f"/api/meetings/{mid}/memory").json() == {"deleted": True}
    d = client.get(f"/api/meetings/{mid}").json()
    assert d["notes"] == "" and len(d["segments"]) == n_segments and services.db.memory_chunks(mid) == []
    assert client.delete("/api/meetings/nope/memory").status_code == 404

    assert client.delete("/api/data").status_code == 400
    assert client.delete("/api/data", params={"confirm": "true"}).json() == {"deleted_meetings": 1}
    assert client.get("/api/meetings").json() == [] and client.get("/api/searches").json() == []
    assert client.get("/api/activity").json() == [] and client.get("/api/stats").json()["meetings_total"] == 0
    assert client.get("/api/settings").status_code == 200  # settings are kept


def test_delete_data_refused_while_live(client):
    mid = client.post("/api/meetings", json={"url": MEET}).json()["id"]
    assert client.delete("/api/data", params={"confirm": "true"}).status_code == 409
    client.post(f"/api/meetings/{mid}/stop")


def test_delete_meeting_removes_its_searches_and_activity(client, services):
    mid = client.post("/api/meetings", json={"url": MEET}).json()["id"]
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    client.post(f"/api/meetings/{mid}/ask", json={"question": "What is the capital of France?"})
    client.post(f"/api/meetings/{mid}/stop")
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "ended")
    assert client.get("/api/activity", params={"meeting_id": mid}).json()
    assert client.delete(f"/api/meetings/{mid}").json() == {"deleted": True}
    assert client.get("/api/activity", params={"meeting_id": mid}).json() == []
    assert client.get("/api/searches", params={"meeting_id": mid}).json() == []


# ------------------------------------------------------------------ health, CORS
def test_health_reports_db_vad_embedding(client):
    h = client.get("/api/health").json()
    assert h["db"]["ok"] and h["db"]["dialect"] == "sqlite"
    assert h["vad"]["engine"] == "energy" and h["embedding"]["backend"] == "fake" and h["embedding"]["ok"]
    assert h["embedding"]["store"] == "json" and "redis" not in h and h["version"]


def test_health_reports_redis(services, redis_url):
    from app.search.cache import RedisCache
    services.settings.redis_url = redis_url
    services.cache = RedisCache(redis_url)
    with TestClient(create_app(services=services)) as c:
        assert c.get("/api/health").json()["redis"] == {"ok": True, "backend": "redis"}


def test_cors_allows_dashboard_and_extension_origins(client):
    ext = "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    r = client.options("/api/settings", headers={"Origin": ext, "Access-Control-Request-Method": "PUT"})
    assert r.headers.get("access-control-allow-origin") == ext
    r = client.get("/api/auth/status", headers={"Origin": "http://localhost:5173"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5173"
    r = client.get("/api/auth/status", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in r.headers


# ------------------------------------------------------------------ auth
def test_auth_status_open_by_default(client):
    assert client.get("/api/auth/status").json() == {"auth_required": False, "password_login": False}
    assert client.post("/api/auth/login", json={"password": "x"}).status_code == 404


def test_password_login_session_tokens(services):
    services.settings.admin_password = "correct horse"
    services.auth = AuthManager(services.settings)
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        assert c.get("/api/auth/status").json() == {"auth_required": True, "password_login": True}
        assert c.get("/api/meetings").status_code == 401
        assert c.post("/api/auth/login", json={"password": "wrong"}).status_code == 401
        r = c.post("/api/auth/login", json={"password": "correct horse"})
        assert r.status_code == 200
        token, exp = r.json()["token"], r.json()["expires_at"]
        assert token.startswith("mm1.") and exp
        h = {"Authorization": f"Bearer {token}"}
        assert c.get("/api/meetings", headers=h).status_code == 200
        assert c.get(f"/api/meetings?token={token}").status_code == 200
        with c.websocket_connect(f"/api/ws?token={token}") as ws:
            mid = c.post("/api/meetings", json={"url": MEET}, headers=h).json()["id"]
            assert ws.receive_json()["meeting_id"] == mid
        c.post(f"/api/meetings/{mid}/stop", headers=h)
        tampered = token[:-2] + ("AA" if not token.endswith("AA") else "BB")
        assert c.get("/api/meetings", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401


def test_session_token_expiry_and_password_change(settings):
    settings.admin_password = "pw1"
    now = [1_000_000.0]
    auth = AuthManager(settings, clock=lambda: now[0])
    token, exp = auth.issue()
    assert auth.check(token) and exp == 1_000_000 + 7 * 24 * 3600
    now[0] += 7 * 24 * 3600 + 1
    assert not auth.check(token)
    settings.admin_password = "pw2"
    assert not AuthManager(settings).verify_session(AuthManager(settings.model_copy(update={"admin_password": "pw1"})).issue()[0])
    # the generated secret is persisted with owner-only permissions
    key = settings.data_dir / "secret.key"
    assert key.exists() and (key.stat().st_mode & 0o077) == 0
    assert AuthManager(settings)._key == AuthManager(settings)._key


def test_login_rate_limit(services):
    services.settings.admin_password = "pw"
    services.settings.login_max_attempts = 3
    services.auth = AuthManager(services.settings)
    with TestClient(create_app(services=services)) as c:
        for _ in range(3):
            assert c.post("/api/auth/login", json={"password": "nope"}).status_code == 401
        r = c.post("/api/auth/login", json={"password": "pw"})
        assert r.status_code == 429 and int(r.headers["retry-after"]) > 0
        assert c.post("/api/auth/login", json={"password": "x" * 600}).status_code == 422


def test_login_limiter_window():
    now = [0.0]
    lim = LoginLimiter(2, 60, clock=lambda: now[0])
    lim.failed("a"), lim.failed("a")
    assert lim.retry_after("a") > 0 and lim.retry_after("b") == 0
    now[0] = 61
    assert lim.retry_after("a") == 0


def test_api_token_and_session_token_both_accepted(services):
    services.settings.api_token = "apitoken"
    services.settings.admin_password = "pw"
    services.auth = AuthManager(services.settings)
    with TestClient(create_app(services=services)) as c:
        tok = c.post("/api/auth/login", json={"password": "pw"}).json()["token"]
        for t in ("apitoken", tok):
            assert c.get("/api/settings", headers={"Authorization": f"Bearer {t}"}).status_code == 200
        assert c.get("/api/settings", headers={"Authorization": "Bearer nope"}).status_code == 401
        assert time.time() > 0

"""Runtime settings: GET/PUT /api/settings, persistence and effect on new sessions and models."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.db import Database
from app.llm.ollama import OllamaLLM
from app.main import create_app
from app.runtime_settings import RuntimeSettingsStore
from app.services.container import Services

from .fakes import FakeBot, factory
from .test_api import MEET, poll


@pytest.fixture
def client(services):
    FakeBot.instances.clear()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        yield c


def test_get_settings_shape_and_env_defaults(client):
    s = client.get("/api/settings").json()
    assert {"assistant", "models", "audio", "language", "privacy", "search", "companion", "tools", "guests",
            "memory"} <= set(s)
    assert s["memory"] == {"cross_meeting": True}  # v4
    # v3: answers in writing by default (spoken answers are opt-in)
    assert s["assistant"] == {"bot_name": "Lumi", "response_policy": "auto", "voice_replies": False, "chat_replies": True}
    # v4: a vision-language model, the 2B one on machines with less than 12 GB of memory
    assert s["models"]["llm_model"] in ("qwen3-vl:4b-instruct", "qwen3-vl:2b-instruct")
    assert s["models"]["embedding_model"] == "nomic-embed-text"
    assert s["models"]["piper_voice"] == "en_US-ljspeech-medium"
    assert s["audio"]["vad_engine"] == "energy"  # from the test settings
    assert s["privacy"] == {"retention_days": 0, "require_consent": True, "crash_reports": "not_asked"}
    assert s["search"] == {"results": 6, "pages_to_read": 3, "cache_ttl_s": 3600, "safe_search": 1}
    assert s["companion"] == {
        "join_policy": "ask", "join_mode": "auto",
        "apps": {"google_meet": "inherit", "teams": "inherit", "zoom": "inherit", "webex": "inherit",
                 "slack": "inherit", "other": "inherit"},
        "snooze_until": None, "ask_timeout_s": 45, "remind_consent": True, "calendar_ics_urls": [],
        "show_companion": True, "launch_at_login": True, "event_choices": {}}
    assert s["guests"] == {"mode": "notes_only", "team_domains": [], "team_names": []}
    # the test fixture allows web search (see conftest); the product default is "ask"
    assert s["tools"] == {"web_search": "allow", "approval_timeout_s": 90, "create_doc": "ask", "create_board": "ask",
                          "share_recap": "ask"}


def test_put_deep_merges_and_persists(client, services, settings):
    r = client.put("/api/settings", json={"assistant": {"bot_name": "Ada"}, "search": {"results": 4}})
    assert r.status_code == 200, r.text
    s = r.json()
    assert s["assistant"]["bot_name"] == "Ada" and s["assistant"]["response_policy"] == "auto"
    assert s["search"]["results"] == 4 and s["search"]["pages_to_read"] == 3
    assert client.get("/api/settings").json() == s
    # a fresh store on the same database (= a restart) sees the change
    fresh = RuntimeSettingsStore(Database(settings.resolved_database_url), settings)
    assert fresh.current().assistant.bot_name == "Ada" and fresh.current().search.results == 4


@pytest.mark.parametrize("patch", [
    {"assistant": {"response_policy": "sometimes"}},
    {"assistant": {"bot_name": ""}},
    {"assistant": {"unknown": 1}},
    {"nonsense": {}},
    {"search": {"results": 500}},
    {"audio": {"vad_engine": "webrtc"}},
    {"models": {"piper_voice": "../../etc/passwd"}},
    {"language": {"translate_to": "not a language"}},
    {"privacy": {"retention_days": -1}},
    {"assistant": "Ada"},
])
def test_put_rejects_invalid(client, patch):
    before = client.get("/api/settings").json()
    r = client.put("/api/settings", json=patch)
    assert r.status_code == 422, (patch, r.text)
    assert client.get("/api/settings").json() == before


def test_new_meetings_use_runtime_settings(client):
    client.put("/api/settings", json={"assistant": {"bot_name": "Ada", "response_policy": "suggest", "voice_replies": False},
                                      "language": {"translate_to": "es"}})
    m = client.post("/api/meetings", json={"url": MEET}).json()
    assert m["bot_name"] == "Ada" and m["response_policy"] == "suggest" and not m["voice_replies"]
    assert m["translate_to"] == "es"
    # explicit values still win
    m2 = client.post("/api/meetings", json={"url": MEET, "bot_name": "Zed", "response_policy": "auto",
                                            "voice_replies": True}).json()
    assert m2["bot_name"] == "Zed" and m2["response_policy"] == "auto" and m2["voice_replies"]
    assert poll(lambda: len(FakeBot.instances) == 2)
    for mid in (m["id"], m2["id"]):
        client.post(f"/api/meetings/{mid}/stop")


def test_llm_model_switches_at_runtime(settings, tmp_path):
    used = []

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/chat":
            used.append(json.loads(req.content)["model"])
            return httpx.Response(200, json={"message": {"content": "hi"}})
        return httpx.Response(200, json={"models": []})
    from app.search.reader import PageReader
    from app.speech.stt import FakeSTT
    from app.speech.tts import FakeTTS
    from app.services.events import EventBus
    svc = Services(settings=settings, db=Database(settings.resolved_database_url), bus=EventBus(),
                   llm=OllamaLLM("http://ollama", "qwen3:4b", transport=httpx.MockTransport(handler)),
                   search=None, reader=PageReader(), stt=FakeSTT(), tts=FakeTTS())
    with TestClient(create_app(services=svc)) as c:
        c.post("/api/assistant/translate", json={"text": "hello", "target": "fr"})
        assert c.put("/api/settings", json={"models": {"llm_model": "llama3.2:3b"}}).status_code == 200
        c.post("/api/assistant/translate", json={"text": "hello", "target": "fr"})
        assert c.get("/api/config").json()["model"] == "llama3.2:3b"
    # the runtime default (v4: the vision-language model) replaces the constructor's model at start
    assert used[0] in ("qwen3-vl:4b-instruct", "qwen3-vl:2b-instruct") and used[1:] == ["llama3.2:3b"]
    # and the stored choice is applied when the server starts again
    svc2 = Services(settings=settings, db=Database(settings.resolved_database_url), bus=EventBus(),
                    llm=OllamaLLM("http://ollama", "qwen3:4b"), search=None, reader=None, stt=FakeSTT(), tts=FakeTTS())
    assert svc2.llm.model == "llama3.2:3b"


def test_tts_and_voice_runtime_switch(services, tmp_path):
    from app.speech.tts import EspeakTTS, PiperTTS
    services.settings.piper_voices_dir = str(tmp_path)
    services.runtime.update({"models": {"tts_backend": "piper", "piper_voice": "de_DE-thorsten-medium"}})
    assert isinstance(services.tts, PiperTTS) and services.tts.voice == str(tmp_path / "de_DE-thorsten-medium.onnx")
    services.runtime.update({"models": {"tts_backend": "espeak"}})
    assert isinstance(services.tts, EspeakTTS)

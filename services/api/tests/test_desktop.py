"""MA_DESKTOP=1: self-contained defaults, non-blocking start-up, health with setup and runtime status."""
from __future__ import annotations

import os
import stat
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, default_desktop_data_dir
from app.main import create_app
from app.search.builtin import BuiltinSearchClient
from app.services.container import build_services
from app.speech.tts import FakeTTS, PiperTTS

FAKE = Path(__file__).parent / "tools" / "fake_llama_server.py"


def test_desktop_defaults(tmp_path, monkeypatch):
    s = Settings(desktop=True, data_dir=tmp_path)
    assert s.llm_backend == "llamacpp" and s.search_backend == "builtin" and s.vad_engine == "silero"
    assert s.resolved_database_url == f"sqlite:///{(tmp_path / 'assistant.db').resolve()}"
    assert s.redis_url == "" and s.browser_profile_dir == tmp_path / "browser-profiles"
    assert s.piper_voice == str(tmp_path / "models" / "voice" / "en_US-ljspeech-medium.onnx")
    assert s.default_bot_name == "Lumi" and s.app_name == "Lumi" and s.user_agent.startswith("Lumi/1.0")
    # explicit settings still win
    s = Settings(desktop=True, data_dir=tmp_path, llm_backend="ollama", search_backend="searxng", vad_engine="energy")
    assert (s.llm_backend, s.search_backend, s.vad_engine) == ("ollama", "searxng", "energy")
    # server defaults are unchanged
    s = Settings(data_dir=tmp_path)
    assert (s.llm_backend, s.search_backend) == ("ollama", "searxng")
    # environment variables
    monkeypatch.setenv("MA_DESKTOP", "1")
    monkeypatch.setenv("MA_DATA_DIR", str(tmp_path / "env"))
    s = Settings()
    assert s.desktop and s.data_dir == tmp_path / "env" and s.llm_backend == "llamacpp"


def test_default_data_dir_per_platform(monkeypatch, tmp_path):
    monkeypatch.setattr(sys, "platform", "darwin")
    assert default_desktop_data_dir() == Path.home() / "Library" / "Application Support" / "Lumi"
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "Local"))
    assert default_desktop_data_dir() == tmp_path / "Local" / "Lumi"
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "xdg"))
    assert default_desktop_data_dir() == tmp_path / "xdg" / "lumi"


def desktop_settings(tmp_path: Path, **kw) -> Settings:
    return Settings(desktop=True, data_dir=tmp_path, stt_backend="fake", tts_backend="fake", vad_engine="energy",
                    model_profile="standard", **kw)


def test_start_up_does_not_wait_for_models(tmp_path):
    svc = build_services(desktop_settings(tmp_path, llama_server_binary=str(tmp_path / "missing" / "llama-server")))
    assert isinstance(svc.search, BuiltinSearchClient) and svc.llm.name == "llamacpp"
    t0 = time.monotonic()
    with TestClient(create_app(services=svc)) as c:
        h = c.get("/api/health").json()
        assert time.monotonic() - t0 < 10
        assert h["desktop"] is True and h["ok"] is False
        assert h["llm"]["backend"] == "llamacpp" and "not installed" in h["llm"]["error"]
        assert h["setup"]["ready"] is False and set(h["setup"]["missing"]) == {"llm", "runtime", "embedding"}
        assert h["runtime"]["chat"]["state"] == "stopped" and h["runtime"]["binary"] is False
        assert h["search"]["backend"] == "builtin" and h["embedding"]["backend"] == "llamacpp"
        cfg = c.get("/api/config").json()
        assert cfg["app_name"] == "Lumi" and cfg["default_bot_name"] == "Lumi" and cfg["desktop"] is True
        # a question before setup is finished fails cleanly
        r = c.post("/api/assistant/ask", json={"question": "Summarize the plan"})
        assert r.status_code == 200 and r.json()["error"]


@pytest.mark.skipif(sys.platform == "win32", reason="uses a shell wrapper")
def test_desktop_end_to_end_with_downloaded_models(tmp_path):
    exe = tmp_path / "bin" / "llama-server"
    exe.parent.mkdir()
    exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" -I "{FAKE}" "$@"\n')
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    # what the first-run download leaves behind (standard profile)
    (tmp_path / "models" / "llm").mkdir(parents=True)
    (tmp_path / "models" / "llm" / "Qwen3-4B-Q4_K_M.gguf").write_bytes(b"GGUF chat")
    (tmp_path / "models" / "embedding").mkdir(parents=True)
    (tmp_path / "models" / "embedding" / "nomic-embed-text-v1.5.Q8_0.gguf").write_bytes(b"GGUF emb")
    svc = build_services(desktop_settings(tmp_path, llama_server_binary=str(exe)))
    assert svc.chat_model_path().name == "Qwen3-4B-Q4_K_M.gguf"
    with TestClient(create_app(services=svc)) as c:
        st = c.get("/api/setup/status").json()
        comps = {x["id"]: x for x in st["components"]}
        assert comps["llm"]["status"] == "ready" and comps["runtime"]["status"] == "ready"
        assert comps["llm"]["name"] == "Language model" and comps["llm"]["technical_name"].startswith("Qwen3 4B")
        models = c.get("/api/models").json()["llm"]
        assert models["current"] == "Qwen3-4B-Q4_K_M.gguf" and models["available"][0]["name"] == "Qwen3-4B-Q4_K_M.gguf"
        assert c.post("/api/models/pull", json={"name": "qwen3:4b"}).status_code == 409
        r = c.post("/api/assistant/ask", json={"question": "Please summarize the plan"})
        assert r.status_code == 200, r.text
        assert r.json()["answer"]  # the (fake) local server answered through the runtime
        for _ in range(100):
            h = c.get("/api/health").json()
            if h["runtime"]["chat"]["state"] == "ready":
                break
            time.sleep(0.05)
        assert h["llm"]["ok"] is True and h["runtime"]["chat"]["state"] == "ready"
        pid = h["runtime"]["chat"]["pid"]
        assert pid
    time.sleep(0.2)
    with pytest.raises(ProcessLookupError):  # stopped with the app
        os.kill(pid, 0)


async def test_piper_falls_back_when_missing(tmp_path):
    fb = FakeTTS()
    tts = PiperTTS(str(tmp_path / "no-piper"), str(tmp_path / "voice.onnx"), fallback=fb)
    speech = await tts.synthesize("Hello")
    assert speech.duration_s > 0 and fb.spoken == ["Hello"]
    h = tts.health()
    assert h["ok"] is True and h["fallback"] == "fake" and "piper binary not found" in h["error"]
    assert not tts.usable()

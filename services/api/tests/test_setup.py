"""First-run setup: model manifest, resumable verified downloads, progress events, cancel, API."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.services.events import EventBus
from app.setup import SetupManager, load_manifest
from app.setup.manager import auto_profile


def blob(n: int, seed: int) -> bytes:
    out = bytearray()
    i = 0
    while len(out) < n:
        out += hashlib.sha256(f"{seed}-{i}".encode()).digest()
        i += 1
    return bytes(out[:n])


FILES = {
    "org/llm-big/resolve/main/big.gguf": blob(900_000, 1),
    "org/llm-small/resolve/main/small.gguf": blob(300_000, 2),
    "org/emb/resolve/main/emb.gguf": blob(200_000, 3),
    "org/whisper-a/resolve/main/model.bin": blob(400_000, 4),
    "org/whisper-a/resolve/main/config.json": b'{"a": 1}',
    "org/whisper-b/resolve/main/model.bin": blob(100_000, 5),
    "org/whisper-b/resolve/main/config.json": b'{"b": 1}',
    "org/voice/resolve/v1/voice.onnx": blob(150_000, 6),
    "org/voice/resolve/v1/voice.onnx.json": b'{"audio": {}}',
}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def manifest(**overrides) -> dict:
    def f(repo, path, rev="main", exact=True, digest=True, **kw):
        data = FILES[f"{repo}/resolve/{rev}/{path}"]
        return {"name": path.rsplit("/", 1)[-1], "repo": repo, "revision": rev, "path": path, "size": len(data),
                "size_exact": exact, "sha256": sha(data) if digest else None, **kw}
    m = {
        "version": 1, "hf_base": "https://models.invalid",
        "profiles": {"standard": {"llm": "big", "whisper": "a"}, "light": {"llm": "small", "whisper": "b"}},
        "components": {
            "llm": {"name": "Language model", "description": "d", "variants": {
                "big": {"technical_name": "Big", "license": "Apache-2.0", "dir": "llm", "files": [f("org/llm-big", "big.gguf")]},
                "small": {"technical_name": "Small", "license": "Apache-2.0", "dir": "llm",
                          "files": [f("org/llm-small", "small.gguf", exact=False, digest=False)]}}},
            "embedding": {"name": "Meeting memory", "description": "d", "variants": {
                "e": {"technical_name": "Emb", "license": "Apache-2.0", "dir": "embedding",
                      "files": [f("org/emb", "emb.gguf")]}}},
            "whisper": {"name": "Speech recognition", "description": "d", "variants": {
                "a": {"technical_name": "W-a", "license": "MIT", "dir": "whisper/a",
                      "files": [f("org/whisper-a", "model.bin"), f("org/whisper-a", "config.json", exact=False, digest=False)]},
                "b": {"technical_name": "W-b", "license": "MIT", "dir": "whisper/b",
                      "files": [f("org/whisper-b", "model.bin"), f("org/whisper-b", "config.json")]}}},
            "voice": {"name": "Voice", "description": "d", "variants": {
                "v": {"technical_name": "Voice", "license": "MIT", "dir": "voice",
                      "files": [f("org/voice", "voice.onnx", rev="v1"), f("org/voice", "voice.onnx.json", rev="v1")]}}},
            "vad": {"name": "Speech detection", "description": "d", "bundled": True, "technical_name": "VAD", "license": "MIT"},
            "runtime": {"name": "AI engine", "description": "d", "bundled": True, "technical_name": "rt", "license": "MIT"},
        },
    }
    for k, v in overrides.items():
        m[k] = v
    return m


class ModelServer:
    """A local file server with HTTP Range support and switches to misbehave."""

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.cut_once: set[str] = set()  # close the connection half-way, the first time
        self.ignore_range: set[str] = set()
        self.delay_s = 0.0
        self.chunk = 64 * 1024
        srv = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                path = self.path.lstrip("/")
                srv.requests.append({"path": path, "range": self.headers.get("Range"), "ua": self.headers.get("User-Agent")})
                data = FILES.get(path)
                if data is None:
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                start = 0
                rng = self.headers.get("Range")
                if rng and path not in srv.ignore_range:
                    start = int(rng.split("=")[1].split("-")[0])
                    if start >= len(data):
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{len(data)}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    self.send_response(206)
                    self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
                else:
                    self.send_response(200)
                body = data[start:]
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Content-Type", "application/octet-stream")
                self.end_headers()
                cut = path in srv.cut_once and not rng
                if cut:
                    srv.cut_once.discard(path)
                for i in range(0, len(body), srv.chunk):
                    if cut and i >= len(body) // 2:
                        self.wfile.flush()
                        self.close_connection = True
                        self.connection.shutdown(2)
                        return
                    self.wfile.write(body[i:i + srv.chunk])
                    if srv.delay_s:
                        time.sleep(srv.delay_s)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def server():
    s = ModelServer()
    yield s
    s.close()


def make_manager(tmp_path: Path, server: ModelServer | None = None, *, bus=None, man=None, transport=None,
                 profile="standard", free=10**12, required=None, binary=True) -> SetupManager:
    settings = Settings(data_dir=tmp_path, llm_backend="fake", model_mirror=server.url if server else "",
                        model_profile=profile, user_agent="Lumi/1.0")
    rt = tmp_path / "llama-server"
    rt.write_bytes(b"#!/bin/sh\n")
    return SetupManager(settings, bus, manifest=man or manifest(), transport=transport,
                        runtime_binary=(lambda: str(rt)) if binary else (lambda: None), vad_ready=lambda: True,
                        required=required or (lambda: ["llm", "embedding", "whisper", "voice", "vad", "runtime"]),
                        disk_free=lambda p: free, retry_delay_s=0.01)


def events(q: asyncio.Queue) -> list[dict]:
    out = []
    while not q.empty():
        out.append(q.get_nowait())
    return out


# ------------------------------------------------------------------ the real manifest
def test_real_manifest():
    m = load_manifest()
    assert set(m["components"]) == {"llm", "embedding", "whisper", "voice", "vad", "runtime"}
    assert set(m["profiles"]) == {"standard", "light"}
    llm = m["components"]["llm"]["variants"]
    # v4: vision-language models (model + vision projector, both from the official Qwen repositories)
    assert llm["qwen3-vl-4b"]["files"][0]["repo"] == "Qwen/Qwen3-VL-4B-Instruct-GGUF"
    assert llm["qwen3-vl-4b"]["files"][0]["name"] == "Qwen3VL-4B-Instruct-Q4_K_M.gguf"
    assert llm["qwen3-vl-4b"]["files"][1] == {**llm["qwen3-vl-4b"]["files"][1], "role": "mmproj",
                                              "name": "mmproj-Qwen3VL-4B-Instruct-F16.gguf", "sha256": None}
    assert llm["qwen3-vl-2b"]["files"][0]["name"] == "Qwen3VL-2B-Instruct-Q8_0.gguf"
    assert llm["qwen3-vl-2b"]["files"][1]["role"] == "mmproj"
    assert all(v["license"] == "Apache-2.0" for v in llm.values())
    assert llm["qwen3-4b"]["legacy"] and llm["qwen3-4b"]["files"][0]["repo"] == "Qwen/Qwen3-4B-GGUF"
    assert m["profiles"]["standard"] == {**m["profiles"]["standard"], "llm": "qwen3-vl-4b", "whisper": "small"}
    assert m["profiles"]["light"]["llm"] == "qwen3-vl-2b"
    assert m["profiles"]["light"]["whisper"] == "base"
    for comp in m["components"].values():
        assert comp["name"] and comp["description"]
        # public names are generic: no technology names in the UI strings
        assert not any(w in (comp["name"] + comp["description"]).lower() for w in ("qwen", "whisper", "llama", "piper"))
        for v in (comp.get("variants") or {}).values():
            assert v["license"] and v["technical_name"]
            for f in v["files"]:
                assert f["size"] and f["repo"] and f["path"]
    voice = m["components"]["voice"]["variants"]["en_US-ljspeech-medium"]["files"]
    assert {f["name"] for f in voice} == {"en_US-ljspeech-medium.onnx", "en_US-ljspeech-medium.onnx.json", "MODEL_CARD"}


def test_urls_use_the_mirror(tmp_path):
    settings = Settings(data_dir=tmp_path, llm_backend="fake", model_profile="standard")
    sm = SetupManager(settings)
    url = sm.files("llm")[0].url
    assert url == "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/Qwen3VL-4B-Instruct-Q4_K_M.gguf"
    assert sm.files("llm")[1].url.endswith("/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/mmproj-Qwen3VL-4B-Instruct-F16.gguf")
    assert sm.files("voice")[0].url.startswith("https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/")
    settings = Settings(data_dir=tmp_path, llm_backend="fake", model_mirror="https://mirror.corp.example/hf/")
    assert SetupManager(settings).files("embedding")[0].url.startswith("https://mirror.corp.example/hf/nomic-ai/")


def test_profiles(tmp_path, monkeypatch):
    sm = make_manager(tmp_path, profile="")
    monkeypatch.setattr("app.setup.manager.total_ram_bytes", lambda: 8 * 1024**3)
    assert auto_profile() == "light" and sm.profile == "light"
    monkeypatch.setattr("app.setup.manager.total_ram_bytes", lambda: 32 * 1024**3)
    assert sm.profile == "standard"
    sm.set_profile("light")  # remembered in models/setup.json
    assert sm.profile == "light" and json.loads((tmp_path / "models" / "setup.json").read_text())["profile"] == "light"
    assert sm.variant_for("llm") == "small" and sm.variant_for("whisper") == "b"
    with pytest.raises(ValueError):
        sm.set_profile("huge")


def test_status_shape(tmp_path):
    sm = make_manager(tmp_path, required=lambda: ["llm", "vad", "runtime"])
    st = sm.status()
    assert st["ready"] is False and st["profile"] == "standard" and st["disk_free_bytes"] == 10**12
    comps = {c["id"]: c for c in st["components"]}
    assert list(comps) == ["llm", "embedding", "whisper", "voice", "vad", "runtime"]
    assert comps["llm"]["status"] == "missing" and comps["llm"]["size_bytes"] == 900_000
    assert comps["llm"]["required"] and not comps["voice"]["required"]
    assert comps["vad"]["status"] == "ready" and comps["runtime"]["status"] == "ready"
    for c in comps.values():
        assert {"id", "name", "description", "size_bytes", "status", "downloaded_bytes"} <= set(c)
    no_rt = make_manager(tmp_path, binary=False)
    rt = {c["id"]: c for c in no_rt.components()}["runtime"]
    assert rt["status"] == "error" and "Reinstall" in rt["error"]


# ------------------------------------------------------------------ downloads against a local HTTP server
async def test_install_everything(tmp_path, server):
    bus = EventBus()
    q = bus.subscribe("*")
    sm = make_manager(tmp_path, server, bus=bus)
    done = []
    sm.on_done(lambda: done.append(True))
    started = sm.install()
    assert started == ["llm", "embedding", "whisper", "voice", "vad", "runtime"]
    await sm.wait(30)
    st = sm.status()
    assert st["ready"] is True, st
    for c in st["components"]:
        assert c["status"] == "ready" and c["downloaded_bytes"] == c["size_bytes"]
    models = tmp_path / "models"
    assert (models / "llm" / "big.gguf").read_bytes() == FILES["org/llm-big/resolve/main/big.gguf"]
    assert (models / "whisper" / "a" / "config.json").read_bytes() == b'{"a": 1}'
    assert not list(models.rglob("*.part"))
    lock = json.loads((models / "lock.json").read_text())
    assert lock["llm/big.gguf"]["sha256"] == sha(FILES["org/llm-big/resolve/main/big.gguf"])
    assert sm.llm_path() == models / "llm" / "big.gguf"
    assert sm.whisper_dir("a") == models / "whisper" / "a" and sm.whisper_dir("b") is None
    assert sm.voice_path() == models / "voice" / "voice.onnx"
    assert done == [True]
    assert all(r["ua"] == "Lumi/1.0" for r in server.requests)
    evs = events(q)
    kinds = [e["type"] for e in evs]
    assert kinds[-1] == "setup_done" and evs[-1]["data"] == {"ready": True}
    progress = [e["data"] for e in evs if e["type"] == "setup_progress"]
    llm_statuses = [p["status"] for p in progress if p["id"] == "llm"]
    assert llm_statuses[0] == "queued" and llm_statuses[-1] == "ready" and "verifying" in llm_statuses
    assert all(e["meeting_id"] == "" for e in evs)
    # a second install has nothing to do
    server.requests.clear()
    sm.install()
    await sm.wait(10)
    assert server.requests == []


async def test_progress_events_are_throttled(tmp_path, server):
    server.delay_s = 0.01  # 900 kB in 64 kB chunks: ~0.15 s per file
    server.chunk = 16 * 1024  # ~56 chunks for the big file
    bus = EventBus()
    q = bus.subscribe("*")
    sm = make_manager(tmp_path, server, bus=bus, required=lambda: ["llm"])
    sm.install(["llm"])
    await sm.wait(30)
    downloading = [e for e in events(q) if e["type"] == "setup_progress" and e["data"]["status"] == "downloading"]
    assert 1 <= len(downloading) <= 6  # not one event per chunk (~4 per second at most)
    assert downloading[-1]["data"]["downloaded_bytes"] <= 900_000


async def test_resume_after_a_dropped_connection(tmp_path, server):
    path = "org/llm-big/resolve/main/big.gguf"
    server.cut_once.add(path)
    sm = make_manager(tmp_path, server, required=lambda: ["llm"])
    sm.install(["llm"])
    await sm.wait(30)
    assert sm.status()["ready"] is True
    reqs = [r for r in server.requests if r["path"] == path]
    assert reqs[0]["range"] is None
    assert len(reqs) == 2 and reqs[1]["range"] and reqs[1]["range"] != "bytes=0-"
    offset = int(reqs[1]["range"].split("=")[1].rstrip("-"))
    assert 0 < offset < 900_000
    assert (tmp_path / "models" / "llm" / "big.gguf").read_bytes() == FILES[path]


async def test_resume_from_a_part_file_after_a_restart(tmp_path, server):
    path = "org/llm-big/resolve/main/big.gguf"
    part = tmp_path / "models" / "llm" / "big.gguf.part"
    part.parent.mkdir(parents=True)
    part.write_bytes(FILES[path][:500_000])
    sm = make_manager(tmp_path, server, required=lambda: ["llm"])
    llm = {c["id"]: c for c in sm.components()}["llm"]
    assert llm["status"] == "missing" and llm["downloaded_bytes"] == 500_000
    sm.install(["llm"])
    await sm.wait(30)
    reqs = [r for r in server.requests if r["path"] == path]
    assert [r["range"] for r in reqs] == ["bytes=500000-"]
    assert (tmp_path / "models" / "llm" / "big.gguf").read_bytes() == FILES[path]


async def test_server_ignoring_range_starts_over(tmp_path, server):
    path = "org/llm-small/resolve/main/small.gguf"
    server.ignore_range.add(path)
    part = tmp_path / "models" / "llm" / "small.gguf.part"
    part.parent.mkdir(parents=True)
    part.write_bytes(b"garbage" * 1000)
    sm = make_manager(tmp_path, server, profile="light", required=lambda: ["llm"])
    sm.install(["llm"])
    await sm.wait(30)
    data = (tmp_path / "models" / "llm" / "small.gguf").read_bytes()
    assert data == FILES[path]
    # no hash in the manifest: recorded on the first download (trust on first use) and checked later
    lock = json.loads((tmp_path / "models" / "lock.json").read_text())
    assert lock["llm/small.gguf"] == {**lock["llm/small.gguf"], "sha256": sha(data), "size": len(data)}


async def test_checksum_mismatch(tmp_path, server):
    man = manifest()
    man["components"]["embedding"]["variants"]["e"]["files"][0]["sha256"] = "0" * 64
    bus = EventBus()
    q = bus.subscribe("*")
    sm = make_manager(tmp_path, server, man=man, bus=bus, required=lambda: ["embedding"])
    sm.install(["embedding"])
    await sm.wait(30)
    emb = {c["id"]: c for c in sm.components()}["embedding"]
    assert emb["status"] == "error" and "checksum mismatch" in emb["error"]
    assert not (tmp_path / "models" / "embedding" / "emb.gguf").exists()
    assert not (tmp_path / "models" / "embedding" / "emb.gguf.part").exists()
    assert sm.status()["ready"] is False
    assert [e["data"] for e in events(q) if e["type"] == "setup_done"] == [{"ready": False}]


async def test_recorded_hash_is_checked_on_a_later_download(tmp_path, server):
    sm = make_manager(tmp_path, server, profile="light", required=lambda: ["llm"])
    sm.install(["llm"])
    await sm.wait(30)
    target = tmp_path / "models" / "llm" / "small.gguf"
    target.unlink()  # the user deleted it; the server now serves something else
    FILES["org/llm-small/resolve/main/small.gguf"], original = blob(300_000, 99), FILES["org/llm-small/resolve/main/small.gguf"]
    try:
        sm.install(["llm"])
        await sm.wait(30)
        llm = {c["id"]: c for c in sm.components()}["llm"]
        assert llm["status"] == "error" and "checksum mismatch" in llm["error"]
    finally:
        FILES["org/llm-small/resolve/main/small.gguf"] = original


async def test_wrong_size_is_rejected(tmp_path, server):
    man = manifest()
    man["components"]["embedding"]["variants"]["e"]["files"][0]["size"] = 123
    sm = make_manager(tmp_path, server, man=man, required=lambda: ["embedding"])
    sm.install(["embedding"])
    await sm.wait(30)
    emb = {c["id"]: c for c in sm.components()}["embedding"]
    assert emb["status"] == "error" and "expected 123" in emb["error"]


async def test_not_found_is_a_clear_error(tmp_path, server):
    man = manifest()
    man["components"]["voice"]["variants"]["v"]["files"][1]["path"] = "missing.json"
    sm = make_manager(tmp_path, server, man=man, required=lambda: ["voice"])
    sm.install(["voice"])
    await sm.wait(30)
    voice = {c["id"]: c for c in sm.components()}["voice"]
    assert voice["status"] == "error" and "HTTP 404" in voice["error"]


async def test_not_enough_disk_space(tmp_path, server):
    sm = make_manager(tmp_path, server, free=50_000, required=lambda: ["llm"])
    sm.install(["llm"])
    await sm.wait(30)
    llm = {c["id"]: c for c in sm.components()}["llm"]
    assert llm["status"] == "error" and "Not enough disk space" in llm["error"]
    assert server.requests == []


async def test_cancel_keeps_the_partial_download(tmp_path, server):
    server.delay_s = 0.05
    server.chunk = 16 * 1024
    bus = EventBus()
    q = bus.subscribe("*")
    sm = make_manager(tmp_path, server, bus=bus, required=lambda: ["llm"])
    sm.install(["llm"])
    for _ in range(200):
        await asyncio.sleep(0.02)
        llm = {c["id"]: c for c in sm.components()}["llm"]
        if llm["status"] == "downloading" and llm["downloaded_bytes"] > 0:
            break
    assert await sm.cancel() is True
    assert not sm.installing
    llm = {c["id"]: c for c in sm.components()}["llm"]
    assert llm["status"] == "missing" and 0 < llm["downloaded_bytes"] < 900_000
    assert (tmp_path / "models" / "llm" / "big.gguf.part").exists()
    assert any(e["type"] == "setup_done" and e["data"].get("cancelled") for e in events(q))
    assert await sm.cancel() is False
    # and it resumes later
    server.delay_s = 0
    sm.install(["llm"])
    await sm.wait(30)
    assert {c["id"]: c for c in sm.components()}["llm"]["status"] == "ready"
    assert any(r["range"] for r in server.requests)


async def test_only_one_install_at_a_time(tmp_path, server):
    server.delay_s = 0.02
    sm = make_manager(tmp_path, server, required=lambda: ["llm"])
    sm.install(["llm"])
    from app.setup import SetupError
    with pytest.raises(SetupError):
        sm.install(["llm"])
    assert await sm.cancel() is True
    with pytest.raises(ValueError):
        sm.install(["nonsense"])  # type: ignore[list-item]


# ------------------------------------------------------------------ with an httpx MockTransport
async def test_download_with_mock_transport_and_redirect(tmp_path):
    data = FILES["org/emb/resolve/main/emb.gguf"]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        if request.url.host == "models.invalid":  # like huggingface.co -> its CDN
            return httpx.Response(302, headers={"location": "https://cdn.invalid/blob/abc"})
        return httpx.Response(200, content=data, headers={"content-length": str(len(data))})

    sm = make_manager(tmp_path, transport=httpx.MockTransport(handler), required=lambda: ["embedding"])
    sm.install(["embedding"])
    await sm.wait(10)
    assert sm.embedding_path().read_bytes() == data
    assert seen == ["https://models.invalid/org/emb/resolve/main/emb.gguf", "https://cdn.invalid/blob/abc"]


async def test_mock_transport_server_errors_are_retried(tmp_path):
    data = FILES["org/emb/resolve/main/emb.gguf"]
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.headers.get("range"))
        if len(calls) < 3:
            return httpx.Response(503)
        return httpx.Response(200, content=data)

    sm = make_manager(tmp_path, transport=httpx.MockTransport(handler), required=lambda: ["embedding"])
    sm.install(["embedding"])
    await sm.wait(10)
    assert len(calls) == 3 and sm.embedding_path() is not None


# ------------------------------------------------------------------ API
def test_setup_api(tmp_path, services, server):
    from app.main import create_app
    services.setup = make_manager(tmp_path, server, bus=services.bus, required=lambda: ["llm", "runtime"], profile="")
    services.setup.set_profile("standard")
    with TestClient(create_app(services=services)) as c:
        st = c.get("/api/setup/status").json()
        assert st["ready"] is False and [x["id"] for x in st["components"]][:2] == ["llm", "embedding"]
        h = c.get("/api/health").json()
        assert h["setup"] == {"ready": False, "profile": "standard", "installing": False, "missing": ["llm"]}
        assert c.post("/api/setup/install", json={"components": ["bogus"]}).status_code == 422
        assert c.post("/api/setup/install", json={"profile": "huge"}).status_code == 422
        with c.websocket_connect("/api/ws?meeting=*") as ws:
            r = c.post("/api/setup/install", json={"components": ["llm"], "profile": "light"})
            assert r.status_code == 202 and r.json() == {"started": True, "profile": "light", "components": ["llm"]}
            types = []
            for _ in range(50):
                ev = ws.receive_json()
                types.append(ev["type"])
                if ev["type"] == "setup_done":
                    assert ev["data"]["ready"] is True
                    break
            assert "setup_progress" in types
        st = c.get("/api/setup/status").json()
        assert st["ready"] is True and st["profile"] == "light"
        assert c.post("/api/setup/cancel").json() == {"cancelled": False}
        about = c.get("/api/setup/about").json()["components"]
        assert {"id": "llm", "variant": "small", "technical_name": "Small", "license": "Apache-2.0", "homepage": None} in about


def test_part_file_sizes_survive_odd_names(tmp_path):
    # the manifest's file names are used as-is under the models folder
    sm = make_manager(tmp_path)
    for spec in sm.files("whisper"):
        assert spec.dest.is_relative_to(tmp_path / "models")
    assert os.sep not in sm.files("llm")[0].name

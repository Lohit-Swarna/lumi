"""The local runtime (llama.cpp's llama-server) supervisor and the OpenAI-compatible clients.

These tests drive a stand-in server (tests/tools/fake_llama_server.py) through the real supervisor:
process start on a free port, health wait, crash restart with backoff, model change, shutdown.
The real llama-server is exercised by tests/test_llamacpp_real.py when it is available.
"""
from __future__ import annotations

import asyncio
import json
import os
import stat
import sys
from pathlib import Path

import httpx
import pytest

from app.agent.semantic import EmbeddingError, OpenAICompatEmbedder, build_embedder
from app.config import Settings
from app.llm import LLMError, build_llm
from app.llm.llamacpp import LlamaCppRuntime, LlamaServer, find_llama_server
from app.llm.openai_compat import OpenAICompatLLM, ThinkFilter

FAKE = Path(__file__).parent / "tools" / "fake_llama_server.py"

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="uses a shell wrapper")


@pytest.fixture
def fake_binary(tmp_path: Path) -> Path:
    exe = tmp_path / "bin" / "llama-server"
    exe.parent.mkdir()
    exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" -I "{FAKE}" "$@"\n')
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    return exe


@pytest.fixture
def model(tmp_path: Path) -> Path:
    p = tmp_path / "models" / "llm" / "tiny.gguf"
    p.parent.mkdir(parents=True)
    p.write_bytes(b"GGUF fake")
    return p


@pytest.fixture
def reqlog(tmp_path: Path, monkeypatch) -> Path:
    log = tmp_path / "requests.jsonl"
    monkeypatch.setenv("FAKE_LLAMA_LOG", str(log))
    return log


def requests_of(log: Path) -> list[dict]:
    return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []


# ------------------------------------------------------------------ think filter / client (no process)
@pytest.mark.parametrize("pieces,expected", [
    (["<think>abc</think>Hello"], "Hello"),
    (["<thi", "nk>abc</th", "ink>Hel", "lo"], "Hello"),
    (["Hello ", "world"], "Hello world"),
    (["Hello <", "b>x"], "Hello <b>x"),
    (["<think>never closed"], ""),
    (["a<think>x</think>b<think>y</think>c"], "abc"),
])
def test_think_filter(pieces, expected):
    f = ThinkFilter()
    out = "".join(f.feed(p) for p in pieces) + f.flush()
    assert out == expected


async def test_openai_compat_payload_json_mode_and_fallback():
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append(body)
        if "response_format" in body:
            return httpx.Response(400, json={"error": {"message": "Failed to initialize samplers"}})
        return httpx.Response(200, json={"choices": [{"message": {"content": "<think>\n\n</think>\n\n{\"a\": 1}"}}]})

    llm = OpenAICompatLLM("http://llm.test", "m", transport=httpx.MockTransport(handler))
    out = await llm.chat([{"role": "user", "content": "hi"}], json_mode=True, max_tokens=20)
    assert out == '{"a": 1}'
    assert seen[0]["response_format"] == {"type": "json_object"}
    assert seen[0]["chat_template_kwargs"] == {"enable_thinking": False}
    assert seen[0]["max_tokens"] == 20 and seen[0]["stream"] is False
    assert "response_format" not in seen[1]  # retried without the grammar
    # later JSON requests don't try the grammar again
    await llm.chat([{"role": "user", "content": "again"}], json_mode=True)
    assert "response_format" not in seen[2]
    await llm.aclose()


async def test_openai_compat_errors_are_llm_errors():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="boom")

    llm = OpenAICompatLLM("http://llm.test/v1", transport=httpx.MockTransport(handler))
    with pytest.raises(LLMError):
        await llm.chat([{"role": "user", "content": "hi"}])
    await llm.aclose()


async def test_embedder_orders_by_index():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/embeddings"
        return httpx.Response(200, json={"data": [{"index": 1, "embedding": [2.0]}, {"index": 0, "embedding": [1.0]}]})

    emb = OpenAICompatEmbedder("http://emb.test", transport=httpx.MockTransport(handler))
    assert await emb.embed(["a", "b"]) == [[1.0], [2.0]]
    await emb.aclose()

    bad = OpenAICompatEmbedder("http://emb.test", transport=httpx.MockTransport(lambda r: httpx.Response(200, json={})))
    with pytest.raises(EmbeddingError):
        await bad.embed(["a"])
    await bad.aclose()


# ------------------------------------------------------------------ the supervisor with a stand-in server
def test_find_binary(fake_binary, monkeypatch):
    assert find_llama_server(str(fake_binary)) == str(fake_binary)
    assert find_llama_server("/nope/llama-server") is None
    monkeypatch.setenv("PATH", str(fake_binary.parent) + os.pathsep + os.environ.get("PATH", ""))
    assert find_llama_server() == str(fake_binary)


async def test_runtime_starts_chats_embeds_and_stops(tmp_path, fake_binary, model, reqlog):
    emb_model = model.parent.parent / "embedding" / "emb.gguf"
    emb_model.parent.mkdir()
    emb_model.write_bytes(b"GGUF")
    settings = Settings(data_dir=tmp_path, llm_backend="llamacpp", llama_server_binary=str(fake_binary),
                        llama_start_timeout_s=20)
    rt = LlamaCppRuntime(settings, chat_model=lambda: model, embedding_model=lambda: emb_model)
    llm = build_llm(settings, runtime=rt)
    emb = build_embedder(settings, runtime=rt)
    assert llm.name == "llamacpp" and emb.name == "llamacpp"
    assert rt.chat.state == "stopped"  # nothing starts until needed
    assert (await llm.health())["ok"] is True  # ready to start: binary and model present

    out = await llm.chat([{"role": "user", "content": "hello"}])
    assert out == "echo: hello"  # the empty think block is gone
    assert rt.chat.state == "ready" and rt.chat.running
    assert json.loads(await llm.chat([{"role": "user", "content": "x"}], json_mode=True)) == {"ok": True}
    streamed = "".join([p async for p in llm.stream([{"role": "user", "content": "there"}])])
    assert streamed == "echo: there"
    vecs = await emb.embed(["abc", "hello"])
    assert vecs == [[3.0, 1.0, 0.5], [5.0, 1.0, 0.5]]
    assert rt.embed.running and rt.embed.port != rt.chat.port

    reqs = requests_of(reqlog)
    chat_req = next(r for r in reqs if r["kind"] == "/v1/chat/completions")
    assert chat_req["body"]["chat_template_kwargs"] == {"enable_thinking": False}
    argv = chat_req["argv"]
    assert argv[argv.index("-m") + 1] == str(model) and "--jinja" in argv and argv[argv.index("--host") + 1] == "127.0.0.1"
    emb_req = next(r for r in reqs if r["kind"] == "/v1/embeddings")
    assert "--embeddings" in emb_req["argv"] and emb_req["argv"][emb_req["argv"].index("--pooling") + 1] == "mean"

    h = rt.health()
    assert h["chat"]["state"] == "ready" and h["embedding"]["state"] == "ready" and h["chat"]["model"] == "tiny.gguf"
    pid = rt.chat._proc.pid
    await rt.aclose()
    assert rt.chat.state == "stopped" and not rt.chat.running
    await asyncio.sleep(0.1)
    with pytest.raises(ProcessLookupError):
        os.kill(pid, 0)
    assert (tmp_path / "logs" / "llama-server-chat.log").exists()
    await llm.aclose()
    await emb.aclose()


async def test_missing_binary_and_model_give_clear_errors(tmp_path, fake_binary, model):
    server = LlamaServer("chat", binary="/nope/llama-server", model=lambda: model)
    with pytest.raises(LLMError, match="runtime is missing"):
        await server.ensure()
    assert server.state == "missing_binary"
    server = LlamaServer("chat", binary=str(fake_binary), model=lambda: None)
    with pytest.raises(LLMError, match="not downloaded yet"):
        await server.ensure()
    assert server.state == "missing_model"
    await server.stop()


async def test_restarts_after_a_crash_with_backoff(tmp_path, fake_binary, model, monkeypatch):
    monkeypatch.setenv("FAKE_LLAMA_CRASH_AFTER", "0.5")
    monkeypatch.setenv("FAKE_LLAMA_CRASH_ONCE", str(tmp_path / "crashed-once"))
    server = LlamaServer("chat", binary=str(fake_binary), model=lambda: model, backoff_base_s=0.2,
                         start_timeout_s=20, log_dir=tmp_path / "logs")
    await server.ensure()
    first_pid = server._proc.pid
    for _ in range(200):
        await asyncio.sleep(0.05)
        if server.restarts == 1 and server.state == "ready":
            break
    assert server.restarts == 1 and server.state == "ready" and server._proc.pid != first_pid
    r = httpx.get(server.url + "/health", trust_env=False)
    assert r.status_code == 200
    await server.stop()


async def test_gives_up_after_too_many_crashes(tmp_path, fake_binary, model, monkeypatch):
    monkeypatch.setenv("FAKE_LLAMA_CRASH_AFTER", "0.3")  # crashes every time
    server = LlamaServer("chat", binary=str(fake_binary), model=lambda: model, backoff_base_s=0.05,
                         max_restarts=2, start_timeout_s=20)
    await server.ensure()
    for _ in range(300):
        await asyncio.sleep(0.05)
        if server.state == "failed":
            break
    assert server.state == "failed" and "in a row" in server.error
    with pytest.raises(LLMError, match="stopped working"):
        await server.ensure()  # no hammering right after giving up
    await server.stop()


async def test_switches_model_when_the_file_changes(tmp_path, fake_binary, model, reqlog):
    current = {"path": model}
    other = model.parent / "other.gguf"
    other.write_bytes(b"GGUF 2")
    server = LlamaServer("chat", binary=str(fake_binary), model=lambda: current["path"], start_timeout_s=20)
    await server.ensure()
    port1 = server.port
    current["path"] = other
    await server.ensure()
    assert server.model_path == other and server.state == "ready"
    async with httpx.AsyncClient(trust_env=False) as c:
        r = await c.post(server.url + "/v1/chat/completions", json={"messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 200
    assert port1 is not None
    await server.stop()


async def test_waits_while_the_model_loads(tmp_path, fake_binary, model, monkeypatch):
    monkeypatch.setenv("FAKE_LLAMA_LOAD_S", "0.8")
    server = LlamaServer("chat", binary=str(fake_binary), model=lambda: model, start_timeout_s=20)
    await server.ensure()  # /health answered 503 for a while
    assert server.state == "ready"
    await server.stop()


async def test_bad_model_fails_with_the_servers_message(tmp_path, fake_binary):
    gone = tmp_path / "gone.gguf"
    gone.write_bytes(b"x")

    def model():
        return gone

    server = LlamaServer("chat", binary=str(fake_binary), model=model, start_timeout_s=20, log_dir=tmp_path / "logs")
    # the file vanishes between the check and the start: the server exits with an error
    orig = server.command

    def command(binary, m, port, mmproj=None):
        gone.unlink(missing_ok=True)
        return orig(binary, m, port)
    server.command = command  # type: ignore[method-assign]
    with pytest.raises(LLMError, match="could not start"):
        await server.ensure()
    assert server.state == "failed" and "model file not found" in server.error
    await server.stop()

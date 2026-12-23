"""Integration test with the REAL llama.cpp llama-server and a tiny random-weight GGUF model.

Skipped unless a llama-server binary and a model (or a vocabulary file to build one) are available:

    # a llama.cpp release (MIT), e.g. the one the desktop app bundles:
    apps/desktop/scripts/fetch-llama-server.sh            # -> apps/desktop/src-tauri/binaries/
    # a vocabulary-only GGUF from the llama.cpp repository (MIT):
    curl -LO https://raw.githubusercontent.com/ggml-org/llama.cpp/master/models/ggml-vocab-qwen2.gguf
    B=apps/desktop/src-tauri/binaries
    MA_TEST_LLAMA_SERVER=$B/llama-server-x86_64-unknown-linux-gnu \\
    MA_TEST_LLAMA_LIB_DIR=$B/llama-libs-x86_64-unknown-linux-gnu \\
    MA_TEST_LLAMA_VOCAB=ggml-vocab-qwen2.gguf python -m pytest -q tests/test_llamacpp_real.py

(MA_TEST_LLAMA_LIB_DIR is only needed when the libraries are not next to the binary, as in the
desktop layout; a plain extracted llama.cpp release folder works without it.)

Instead of MA_TEST_LLAMA_VOCAB, MA_TEST_LLAMA_MODEL can point at any chat GGUF. The model's answers
are gibberish (random weights); the test checks the plumbing: start, health, chat, JSON mode,
streaming, embeddings, shutdown.
"""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import pytest

from app.agent.semantic import build_embedder
from app.config import Settings
from app.llm import build_llm
from app.llm.llamacpp import LlamaCppRuntime

pytestmark = pytest.mark.llamacpp


def _binary() -> str | None:
    env = os.environ.get("MA_TEST_LLAMA_SERVER")
    if env:
        return env if Path(env).is_file() else None
    return shutil.which("llama-server")


@pytest.fixture(scope="module")
def tiny_model(tmp_path_factory) -> Path:
    given = os.environ.get("MA_TEST_LLAMA_MODEL")
    if given:
        if not Path(given).is_file():
            pytest.skip(f"MA_TEST_LLAMA_MODEL not found: {given}")
        return Path(given)
    vocab = os.environ.get("MA_TEST_LLAMA_VOCAB")
    if not vocab or not Path(vocab).is_file():
        pytest.skip("set MA_TEST_LLAMA_VOCAB (a ggml-vocab-*.gguf) or MA_TEST_LLAMA_MODEL")
    pytest.importorskip("gguf")
    from .tools.make_tiny_gguf import make_tiny_gguf
    return make_tiny_gguf(vocab, tmp_path_factory.mktemp("tiny") / "tiny.gguf")


@pytest.fixture
def binary() -> str:
    b = _binary()
    if not b:
        pytest.skip("no llama-server binary (set MA_TEST_LLAMA_SERVER)")
    return b


async def test_real_llama_server_chat_json_stream_embeddings(tmp_path, binary, tiny_model):
    settings = Settings(data_dir=tmp_path, llm_backend="llamacpp", llama_server_binary=binary,
                        llama_lib_dir=os.environ.get("MA_TEST_LLAMA_LIB_DIR", ""),
                        llama_ctx_size=512, llama_start_timeout_s=120)
    rt = LlamaCppRuntime(settings, chat_model=lambda: tiny_model, embedding_model=lambda: tiny_model)
    llm = build_llm(settings, runtime=rt)
    emb = build_embedder(settings, runtime=rt)
    try:
        text = await llm.chat([{"role": "user", "content": "Say hello"}], max_tokens=12)
        assert isinstance(text, str)  # random weights: any text
        assert rt.chat.state == "ready"
        js = await llm.chat([{"role": "user", "content": "Reply with JSON"}], json_mode=True, max_tokens=16)
        if llm._json_mode_ok:  # the vocabulary supports a JSON grammar: the reply is JSON (maybe cut by max_tokens)
            assert js.lstrip().startswith("{")
            try:
                json.loads(js)
            except ValueError:
                pass
        pieces = [p async for p in llm.stream([{"role": "user", "content": "Count"}], max_tokens=8)]
        assert all(isinstance(p, str) for p in pieces)
        vecs = await emb.embed(["first passage", "second passage"])
        assert len(vecs) == 2 and len(vecs[0]) > 0 and len(vecs[0]) == len(vecs[1])
        assert rt.embed.state == "ready" and rt.embed.port != rt.chat.port
        health = await llm.health()
        assert health["ok"] and health["runtime"] == "ready"
    finally:
        pid = rt.chat._proc.pid if rt.chat._proc else None
        await rt.aclose()
        await llm.aclose()
        await emb.aclose()
    assert not rt.chat.running and not rt.embed.running
    if pid:
        with pytest.raises(ProcessLookupError):
            os.kill(pid, 0)

import json

import httpx
import pytest

from app.llm.base import LLMError, clean_output, parse_json
from app.llm.ollama import OllamaLLM
from app.search.reader import FetchBlocked, PageReader, extract_text
from app.search.searxng import SearchError, SearxngClient

from .conftest import PAGE_HTML, searx_transport


async def test_searxng_parses_and_filters_results():
    calls = []
    c = SearxngClient("http://searx.test", transport=searx_transport(calls))
    r = await c.search("capital of France", limit=5)
    assert [x.domain for x in r.results] == ["example.org", "example.com"]  # ftp result dropped
    q = calls[0].url.params
    assert q["format"] == "json" and q["q"] == "capital of France"
    src = r.results[0].to_source(1)
    assert src["index"] == 1 and src["url"].startswith("https://")


async def test_searxng_json_disabled_gives_clear_error():
    c = SearxngClient("http://s", transport=httpx.MockTransport(lambda r: httpx.Response(403)))
    with pytest.raises(SearchError, match="json"):
        await c.search("x")


def test_extract_text_keeps_article_drops_chrome():
    title, text = extract_text(PAGE_HTML)
    assert title == "Paris"
    assert "capital and most populous city" in text
    assert "menu menu" not in text and "cookie banner" not in text


async def test_reader_blocks_private_addresses():
    r = PageReader()
    for url in ("http://127.0.0.1/admin", "http://localhost:8080/", "http://10.0.0.5/", "file:///etc/passwd"):
        with pytest.raises(FetchBlocked):
            await r.read(url)
    await r.aclose()


def test_parse_json_variants():
    assert parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json('<think>hmm</think> Sure: {"action": "search"} done') == {"action": "search"}
    assert clean_output("<think>x</think>Hello") == "Hello"
    with pytest.raises(LLMError):
        parse_json("no json here")


async def test_ollama_client_payload_and_think_stripping():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "qwen3:4b"}]})
        seen.update(json.loads(request.content))
        return httpx.Response(200, json={"message": {"role": "assistant", "content": "<think>plan</think>Answer."}})

    llm = OllamaLLM("http://ollama.test", "qwen3:4b", transport=httpx.MockTransport(handler))
    out = await llm.chat([{"role": "user", "content": "hi"}], json_mode=True, max_tokens=50)
    assert out == "Answer."
    assert seen["think"] is False and seen["format"] == "json" and seen["stream"] is False
    assert seen["options"]["num_predict"] == 50
    assert (await llm.health())["ok"] is True


async def test_ollama_retries_without_think_on_old_servers():
    payloads = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        payloads.append(body)
        if "think" in body:
            return httpx.Response(400, json={"error": "invalid field think"})
        return httpx.Response(200, json={"message": {"content": "ok"}})

    llm = OllamaLLM("http://o", "m", transport=httpx.MockTransport(handler))
    assert await llm.chat([{"role": "user", "content": "x"}]) == "ok"
    assert len(payloads) == 2


async def test_ollama_unreachable_raises_llm_error():
    def handler(request):
        raise httpx.ConnectError("refused")
    llm = OllamaLLM("http://o", "m", transport=httpx.MockTransport(handler))
    with pytest.raises(LLMError, match="cannot reach"):
        await llm.chat([{"role": "user", "content": "x"}])
    assert (await llm.health())["ok"] is False


async def test_ollama_streaming_skips_think_blocks():
    lines = [{"message": {"content": "<think>"}}, {"message": {"content": "secret"}}, {"message": {"content": "</think>Hi"}},
             {"message": {"content": " there"}, "done": True}]
    body = "\n".join(json.dumps(x) for x in lines)
    llm = OllamaLLM("http://o", "m", transport=httpx.MockTransport(lambda r: httpx.Response(200, text=body)))
    out = "".join([p async for p in llm.stream([{"role": "user", "content": "x"}])])
    assert out == "Hi there"

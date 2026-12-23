"""Search caching, deduplication, ranking, page extraction, JS rendering and search history."""
import asyncio
import threading
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest

from app.agent.agent import MeetingAgent
from app.llm.fake import FakeLLM
from app.search.cache import MemoryCache, RedisCache, cache_key
from app.search.pipeline import ResearchPipeline
from app.search.ranking import dedupe, freshness, normalize_url, rank
from app.search.reader import FetchBlocked, PageReader, PageRenderer, extract_main, trafilatura_available
from app.search.searxng import SearchResult, SearxngClient

from .conftest import PAGE_HTML, chromium_path, page_transport, searx_transport


# ------------------------------------------------------------------ normalisation and dedupe
def test_normalize_url_variants_collapse():
    a = normalize_url("https://www.Example.org/Paris/?utm_source=x&b=2&a=1#section")
    b = normalize_url("http://example.org/Paris?a=1&b=2&fbclid=abc")
    assert a == b == "https://example.org/Paris?a=1&b=2"
    assert normalize_url("https://example.org:8443/x") == "https://example.org:8443/x"


def test_dedupe_merges_engines_and_keeps_best_snippet():
    rs = [SearchResult("Paris", "https://example.org/paris", "short", "bing", engines=["bing"]),
          SearchResult("Other", "https://other.net/", "x", "brave"),
          SearchResult("Paris - long", "https://www.example.org/paris/?utm_medium=e", "a much longer snippet", "google")]
    out = dedupe(rs)
    assert len(out) == 2
    assert out[0].engines == ["bing", "google"] and out[0].snippet == "a much longer snippet"


# ------------------------------------------------------------------ ranking
def test_rank_prefers_relevance_agreement_and_freshness():
    now = datetime(2026, 12, 1, tzinfo=timezone.utc)
    rs = [
        SearchResult("Cooking pasta at home", "https://food.example/pasta", "Recipes and tips", "a", engines=["a"]),
        SearchResult("Python 3.14 release notes", "https://python.example/314", "What's new in the Python 3.14 release",
                     "a", engines=["a", "b", "c"], published=(now - timedelta(days=3)).isoformat()),
        SearchResult("Python release history", "https://wiki.example/python", "Python release versions",
                     "b", engines=["b"], published="2015-01-01"),
    ]
    out = rank(rs, "latest Python release", now=now)
    assert out[0].url == "https://python.example/314"
    assert out[-1].url == "https://food.example/pasta"
    assert all(0.0 <= r.score <= 1.0 for r in out)
    assert freshness((now - timedelta(days=1)).isoformat(), now) > freshness("2015-01-01", now)
    assert freshness(None) is None and freshness("not a date") is None


def test_rank_spreads_domains():
    rs = [SearchResult(f"Python release {i}", f"https://same.example/{i}", "python release", "a") for i in range(3)]
    rs.append(SearchResult("Python release elsewhere", "https://other.example/", "python release", "a"))
    out = rank(rs, "python release")
    assert out[1].domain == "other.example"  # diversity beats the 2nd page from the same site


# ------------------------------------------------------------------ cache
async def test_memory_cache_ttl_and_lru():
    now = [0.0]
    c = MemoryCache(max_items=2, clock=lambda: now[0])
    await c.set("a", {"v": 1}, ttl_s=10)
    await c.set("b", {"v": 2}, ttl_s=10)
    assert (await c.get("a")) == {"v": 1}  # touch a -> b is least recently used
    await c.set("c", {"v": 3}, ttl_s=10)
    assert await c.get("b") is None and await c.get("a") and await c.get("c")
    now[0] = 11
    assert await c.get("a") is None
    await c.set("z", {"v": 0}, ttl_s=0)  # ttl 0 = caching off
    assert await c.get("z") is None
    assert cache_key("Hello  World") == cache_key("hello world")


async def test_pipeline_caches_records_and_reads_pages():
    calls: list = []
    pipe = ResearchPipeline(SearxngClient("http://s", transport=searx_transport(calls)),
                            PageReader(transport=page_transport(), allow_private=True), MemoryCache())
    history: list = []
    record = lambda *a: history.append(a)  # noqa: E731
    first = await pipe.run("capital of France", limit=3, pages=1, record=record)
    assert not first.cached and first.results[0].domain == "example.org"
    assert "2.1 million" in first.results[0].content
    second = await pipe.run("Capital of  France", limit=3, pages=1, record=record)
    assert second.cached and second.results[0].content == first.results[0].content
    assert len([c for c in calls if c.url.path == "/search"]) == 1
    assert [h[1] for h in history] == [False, True]
    src = history[0][3][0]
    assert set(src) >= {"index", "title", "url", "domain", "snippet", "score", "engine"} and 0 < src["score"] <= 1
    third = await pipe.run("capital of France", limit=3, pages=1, cache_ttl_s=0)
    assert not third.cached


async def test_redis_cache_roundtrip(redis_url):
    cache = RedisCache(redis_url)
    try:
        assert (await cache.health())["ok"]
        pipe = ResearchPipeline(SearxngClient("http://s", transport=searx_transport()), None, cache)
        first = await pipe.run("redis cached query", limit=2, pages=0)
        second = await pipe.run("redis cached query", limit=2, pages=0)
        assert not first.cached and second.cached
        assert [r.url for r in second.results] == [r.url for r in first.results]
        key = cache_key("redis cached query", limit=2, pages=0, language="auto", safe=1)
        assert 0 < await cache.client.ttl(key) <= 3600
        await cache.clear()
        assert await cache.get(key) is None
    finally:
        await cache.aclose()


async def test_redis_cache_failure_is_a_miss():
    cache = RedisCache("redis://127.0.0.1:1/0")
    assert await cache.get("k") is None
    await cache.set("k", {"a": 1}, 10)  # must not raise
    assert (await cache.health())["ok"] is False
    await cache.aclose()


# ------------------------------------------------------------------ extraction
@pytest.mark.skipif(not trafilatura_available(), reason="trafilatura not installed")
def test_trafilatura_extracts_main_text():
    html = "<html><head><title>T</title></head><body><nav>" + "menu " * 50 + "</nav><article><h1>Big news</h1>" + \
        "<p>" + "The committee approved the new transit budget after a long debate. " * 6 + "</p></article>" + \
        "<div class='comments'>" + "spam comment " * 30 + "</div></body></html>"
    title, text, how = extract_main(html, 4000)
    assert how == "trafilatura" and "transit budget" in text and "menu menu" not in text and "spam comment" not in text


def test_extract_main_falls_back_to_bs4_for_tiny_pages():
    title, text, how = extract_main("<html><head><title>Tiny</title></head><body><p>ok</p></body></html>")
    assert title == "Tiny" and how in ("bs4", "trafilatura")


async def test_searxng_passes_safe_search_and_engines():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(dict(req.url.params))
        return httpx.Response(200, json={"results": [
            {"url": "https://a.example/x", "title": "A", "content": "a", "engine": "bing", "engines": ["bing", "brave"]},
            {"url": "https://www.a.example/x/", "title": "A again", "content": "aa", "engine": "google"}]})
    c = SearxngClient("http://s", transport=httpx.MockTransport(handler))
    r = await c.search("q", safe_search=2)
    assert seen[0]["safesearch"] == "2"
    assert len(r.results) == 1 and set(r.results[0].engines) == {"bing", "brave", "google"}


# ------------------------------------------------------------------ JS rendering (real Chromium)
JS_PAGE = b"""<html><head><title>JS app</title></head><body><div id=root></div><script>
document.getElementById('root').innerHTML = '<article><h1>Rendered</h1><p>' +
  'This paragraph only exists after JavaScript runs in a real browser engine. '.repeat(12) + '</p></article>';
</script></body></html>"""


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        self.send_response(200)
        self.send_header("content-type", "text/html")
        self.end_headers()
        self.wfile.write(JS_PAGE)

    def log_message(self, *a):  # noqa: D401
        pass


@pytest.fixture
def js_server():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}/app"
    srv.shutdown()


@pytest.mark.browser
async def test_render_fallback_with_chromium(js_server):
    exe = chromium_path()
    if exe is None:
        pytest.skip("no Chromium available")
    renderer = PageRenderer(executable_path=exe, allow_private=True, timeout_s=20)
    reader = PageReader(allow_private=True, renderer=renderer, render_min_chars=200)
    try:
        page = await reader.read(js_server)
        assert page.rendered and "only exists after JavaScript" in page.text
        static = PageReader(allow_private=True)
        assert "only exists after JavaScript" not in (await static.read(js_server)).text
        await static.aclose()
        # the SSRF guard applies to the renderer too
        strict = PageRenderer(executable_path=exe, allow_private=False)
        with pytest.raises(FetchBlocked):
            await strict.render(js_server)
        await strict.aclose()
    finally:
        await reader.aclose()


# ------------------------------------------------------------------ history through the API
def test_search_history_and_sources_api(services):
    from fastapi.testclient import TestClient

    from app.main import create_app
    app = create_app(services=services)
    with TestClient(app) as c:
        for _ in range(2):
            r = c.post("/api/assistant/ask", json={"question": "What is the capital of France?", "force_search": True})
            assert r.status_code == 200 and r.json()["used_search"]
        hist = c.get("/api/searches").json()
        assert len(hist) == 2 and [h["cached"] for h in hist] == [True, False]  # newest first
        assert hist[0]["meeting_id"] is None and hist[1]["results"][0]["url"] == "https://example.org/paris"
        assert hist[0]["latency_ms"] >= 0
        assert c.get("/api/searches", params={"limit": 1}).json()[0]["id"] == hist[0]["id"]
        assert c.get("/api/searches", params={"limit": 0}).status_code == 422


async def test_agent_answer_records_research_activity():
    agent = MeetingAgent(FakeLLM(), SearxngClient("http://s", transport=searx_transport()),
                         PageReader(transport=page_transport(), allow_private=True))
    ans = await agent.answer("What is the capital of France?")
    agents = [a["agent"] for a in agent.activity.recent]
    assert {"intent", "coordinator", "research", "context", "answer"} <= set(agents)
    assert ans.grounded and ans.sources[0]["score"] > 0
    await asyncio.sleep(0)


def test_page_html_fixture_still_extracts():
    assert "2.1 million" in extract_main(PAGE_HTML)[1]

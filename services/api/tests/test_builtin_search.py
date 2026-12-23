"""Built-in web search (DuckDuckGo HTML + Wikipedia API) with recorded fixtures; no network."""
from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest

from app.agent.agent import MeetingAgent
from app.llm.fake import FakeLLM
from app.search.builtin import BuiltinSearchClient, RateLimiter, parse_duckduckgo, parse_wikipedia
from app.search.cache import MemoryCache
from app.search.pipeline import ResearchPipeline
from app.search.reader import PageReader
from app.search.searxng import SearchError

from .conftest import page_transport

FIX = Path(__file__).parent / "fixtures"
DDG = (FIX / "ddg_results.html").read_text()
ANOMALY = (FIX / "ddg_anomaly.html").read_text()
WIKI = json.loads((FIX / "wikipedia_search.json").read_text())


def test_parse_duckduckgo():
    results = parse_duckduckgo(DDG)
    assert [r.url for r in results] == ["https://en.wikipedia.org/wiki/Paris", "https://www.britannica.com/place/Paris",
                                        "https://www.france.fr/en/paris"]  # the ad and the duplicate are gone
    first = results[0]
    assert first.title == "Paris - Wikipedia" and first.engine == "duckduckgo"
    assert first.snippet.startswith("Paris is the capital and largest city of France")
    assert "&" in results[1].title  # entities decoded


def test_parse_duckduckgo_bot_check():
    from app.search.builtin import BlockedError
    with pytest.raises(BlockedError):
        parse_duckduckgo(ANOMALY)


def test_parse_wikipedia():
    results = parse_wikipedia(WIKI, "en")
    assert [r.url for r in results] == ["https://en.wikipedia.org/wiki/Paris", "https://en.wikipedia.org/wiki/France",
                                        "https://en.wikipedia.org/wiki/List_of_capitals_of_France"]
    assert results[0].title == "Paris - Wikipedia" and results[0].engine == "wikipedia"
    assert results[0].snippet.startswith("Capital and largest city of France. Paris is the capital")
    assert "<span" not in results[0].snippet and "&amp;" not in results[2].snippet
    assert parse_wikipedia({"pages": [{"title": "no key"}]}, "en") == []
    assert parse_wikipedia([], "en") == []  # type: ignore[arg-type]


def transport(calls: list, *, ddg: str | int = DDG, wiki: dict | int = WIKI) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.host == "html.duckduckgo.com":
            return httpx.Response(ddg, text="") if isinstance(ddg, int) else httpx.Response(200, text=ddg)
        if request.url.host.endswith("wikipedia.org"):
            return httpx.Response(wiki, json={}) if isinstance(wiki, int) else httpx.Response(200, json=wiki)
        return httpx.Response(404)
    return httpx.MockTransport(handler)


async def test_client_merges_sources_and_identifies_itself():
    calls: list[httpx.Request] = []
    c = BuiltinSearchClient(user_agent="Lumi/1.0", min_interval_s=0, transport=transport(calls))
    resp = await c.search("capital of France", limit=6, language="en", safe_search=2)
    urls = [r.url for r in resp.results]
    assert urls[0] == "https://en.wikipedia.org/wiki/Paris"
    paris = resp.results[0]
    assert set(paris.engines) == {"duckduckgo", "wikipedia"}  # found by both: merged
    assert "https://en.wikipedia.org/wiki/France" in urls and "https://www.britannica.com/place/Paris" in urls
    ddg = next(r for r in calls if r.url.host == "html.duckduckgo.com")
    wiki = next(r for r in calls if r.url.host.endswith("wikipedia.org"))
    assert ddg.method == "POST" and ddg.headers["user-agent"] == "Lumi/1.0"
    form = parse_qs(ddg.content.decode())
    assert form["q"] == ["capital of France"] and form["kp"] == ["1"] and form["kl"] == ["us-en"]
    assert wiki.url.host == "en.wikipedia.org" and wiki.url.params["q"] == "capital of France"
    assert wiki.headers["user-agent"] == "Lumi/1.0"
    calls.clear()
    def split():
        d = next(r for r in calls if r.url.host == "html.duckduckgo.com")
        w = next(r for r in calls if r.url.host.endswith("wikipedia.org"))
        calls.clear()
        return parse_qs(d.content.decode()), w
    await c.search("Hauptstadt von Frankreich", language="de-DE", safe_search=0)
    form, wiki = split()
    assert form["kl"] == ["de-de"] and form["kp"] == ["-2"] and wiki.url.host == "de.wikipedia.org"
    await c.search("x", language="auto")
    form, wiki = split()
    assert "kl" not in form and wiki.url.host == "en.wikipedia.org"
    assert (await c.health())["ok"] is True
    await c.aclose()


async def test_one_source_blocked_the_other_still_answers():
    calls: list[httpx.Request] = []
    c = BuiltinSearchClient(min_interval_s=0, transport=transport(calls, ddg=ANOMALY))
    resp = await c.search("capital of France")
    assert resp.results and all(r.engine == "wikipedia" for r in resp.results)
    assert "duckduckgo" in c.blocked_until and "bot check" in c.last_errors["duckduckgo"]
    # while blocked, DuckDuckGo is not asked again
    calls.clear()
    await c.search("another question")
    assert not any(r.url.host == "html.duckduckgo.com" for r in calls)
    h = await c.health()
    assert h["ok"] is True and h["blocked"] == ["duckduckgo"]
    await c.aclose()


async def test_rate_limited_answers_count_as_blocked():
    c = BuiltinSearchClient(min_interval_s=0, transport=transport([], ddg=202, wiki=429))
    with pytest.raises(SearchError, match="unavailable"):
        await c.search("anything")
    assert (await c.health())["ok"] is False
    await c.aclose()


async def test_network_failure_raises_search_error():
    def handler(request):
        raise httpx.ConnectError("blocked by the network")
    c = BuiltinSearchClient(min_interval_s=0, transport=httpx.MockTransport(handler))
    with pytest.raises(SearchError):
        await c.search("anything")
    await c.aclose()


async def test_rate_limiter_spaces_requests():
    now = [100.0]
    slept: list[float] = []

    async def sleep(s):
        slept.append(s)
        now[0] += s

    rl = RateLimiter(1.0, clock=lambda: now[0], sleep=sleep)
    await rl.wait()
    await rl.wait()
    now[0] += 0.25
    await rl.wait()
    assert slept == [1.0, 0.75]


async def test_pipeline_ranks_reads_caches_and_cites():
    calls: list[httpx.Request] = []
    client = BuiltinSearchClient(min_interval_s=0, transport=transport(calls))
    reader = PageReader(transport=page_transport(), allow_private=True)
    pipeline = ResearchPipeline(client, reader, MemoryCache())
    recorded = []
    out = await pipeline.run("capital of France", limit=4, pages=2,
                             record=lambda q, cached, ms, src: recorded.append((q, cached, src)))
    assert not out.cached and len(out.results) == 4
    assert out.results[0].content  # the top pages were read
    assert recorded[0][2][0]["engine"] in ("duckduckgo", "wikipedia") and recorded[0][2][0]["index"] == 1
    n = len(calls)
    again = await pipeline.run("Capital of  France", limit=4, pages=2)
    assert again.cached and len(calls) == n  # answered from the cache: the sources are not asked again

    agent = MeetingAgent(FakeLLM(), client, reader, name="Lumi", pipeline=pipeline)
    ans = await agent.answer("What is the capital of France?", force_search=True)
    assert ans.used_search and ans.sources and "[1]" in ans.text
    assert ans.sources[0]["url"].startswith("https://")
    await client.aclose()

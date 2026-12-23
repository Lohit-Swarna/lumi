"""The research pipeline: cached search -> dedupe -> rank -> read top pages -> re-rank -> record."""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Callable

from .cache import MemoryCache, SearchCache, cache_key
from .ranking import dedupe, rank
from .reader import PageReader
from .searxng import SearchResponse, SearchResult, SearxngClient

# record(query, cached, latency_ms, sources) is called once per search (search history)
Recorder = Callable[[str, bool, int, list[dict[str, Any]]], None]


@dataclass
class ResearchResult:
    query: str
    results: list[SearchResult] = field(default_factory=list)
    answers: list[str] = field(default_factory=list)
    infobox: str = ""
    cached: bool = False
    latency_ms: int = 0


class ResearchPipeline:
    def __init__(self, search: SearxngClient, reader: PageReader | None, cache: SearchCache | None = None):
        self.search = search
        self.reader = reader
        self.cache = cache or MemoryCache()

    async def run(self, query: str, *, limit: int = 6, pages: int = 3, language: str = "auto", safe_search: int = 1,
                  cache_ttl_s: int = 3600, record: Recorder | None = None) -> ResearchResult:
        t0 = time.perf_counter()
        key = cache_key(query, limit=limit, pages=pages, language=language or "auto", safe=safe_search)
        hit = await self.cache.get(key) if cache_ttl_s > 0 else None
        if hit is not None:
            resp = SearchResponse.from_dict(hit)
            out = ResearchResult(query, resp.results, resp.answers, resp.infobox, cached=True)
        else:
            # ask for more than we need: dedupe and ranking pick the best `limit`
            resp = await self.search.search(query, limit=max(limit * 2, limit + 4), language=language or "auto",
                                            safe_search=safe_search)
            results = rank(dedupe(resp.results), query)[:limit]
            if self.reader and results and pages > 0:
                to_read = results[:pages]
                got = await self.reader.read_many([r.url for r in to_read])
                for r in to_read:
                    page = got.get(r.url)
                    if page:
                        r.content = page.text
                        if page.title and len(r.title) < 8:
                            r.title = page.title
                results = rank(results, query)  # page text now counts too
            out = ResearchResult(query, results, resp.answers, resp.infobox, cached=False)
            await self.cache.set(key, SearchResponse(query, results, resp.answers, resp.infobox).to_dict(), cache_ttl_s)
        out.latency_ms = int((time.perf_counter() - t0) * 1000)
        if record is not None:
            record(query, out.cached, out.latency_ms, [r.to_source(i) for i, r in enumerate(out.results, 1)])
        return out

"""Client for a self-hosted SearXNG metasearch instance (https://github.com/searxng/searxng, AGPL-3.0).

SearXNG runs as its own service; this client only talks to its JSON API, so no SearXNG
code is linked into this project.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any
from urllib.parse import urlparse

import httpx


@dataclass
class SearchResult:
    title: str
    url: str
    snippet: str = ""
    engine: str = ""
    published: str | None = None
    content: str = ""  # full page text, filled in by the reader
    engines: list[str] = field(default_factory=list)  # every engine that returned this URL
    score: float = 0.0  # 0..1, set by app.search.ranking

    @property
    def domain(self) -> str:
        return (urlparse(self.url).hostname or "").removeprefix("www.")

    def to_source(self, index: int) -> dict[str, Any]:
        return {"index": index, "title": self.title, "url": self.url, "domain": self.domain, "snippet": self.snippet[:300],
                "score": round(float(self.score), 3), "engine": self.engine or (self.engines[0] if self.engines else "")}

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "SearchResult":
        return cls(title=d.get("title", ""), url=d.get("url", ""), snippet=d.get("snippet", ""), engine=d.get("engine", ""),
                   published=d.get("published"), content=d.get("content", ""), engines=list(d.get("engines") or []),
                   score=float(d.get("score") or 0.0))


@dataclass
class SearchResponse:
    query: str
    results: list[SearchResult] = field(default_factory=list)
    answers: list[str] = field(default_factory=list)
    infobox: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {"query": self.query, "results": [asdict(r) for r in self.results], "answers": self.answers, "infobox": self.infobox}

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "SearchResponse":
        return cls(query=d.get("query", ""), results=[SearchResult.from_dict(r) for r in d.get("results", [])],
                   answers=list(d.get("answers") or []), infobox=d.get("infobox", ""))


class SearchError(RuntimeError):
    pass


class SearxngClient:
    def __init__(self, base_url: str, *, timeout: float = 10.0, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self._client = httpx.AsyncClient(base_url=self.base_url, timeout=timeout, transport=transport,
                                         headers={"Accept": "application/json"})

    async def search(self, query: str, *, limit: int = 6, language: str = "auto", time_range: str | None = None,
                     categories: str = "general", safe_search: int = 1) -> SearchResponse:
        params: dict[str, Any] = {"q": query, "format": "json", "language": language or "auto",
                                  "safesearch": safe_search, "categories": categories}
        if time_range:
            params["time_range"] = time_range
        try:
            r = await self._client.get("/search", params=params)
        except httpx.HTTPError as e:
            raise SearchError(f"cannot reach SearXNG at {self.base_url}: {e}") from e
        if r.status_code == 403:
            raise SearchError("SearXNG refused the JSON API. Add 'json' to search.formats in settings.yml.")
        if r.status_code >= 400:
            raise SearchError(f"SearXNG returned HTTP {r.status_code}")
        try:
            data = r.json()
        except ValueError as e:
            raise SearchError("SearXNG returned invalid JSON") from e
        from .ranking import dedupe
        results: list[SearchResult] = []
        for item in data.get("results", []):
            url = item.get("url") or ""
            if not isinstance(url, str) or not url.startswith(("http://", "https://")):
                continue
            engine = str(item.get("engine") or "")
            engines = [str(e) for e in (item.get("engines") or []) if e] or ([engine] if engine else [])
            results.append(SearchResult(
                title=str(item.get("title") or url).strip(),
                url=url,
                snippet=str(item.get("content") or "").strip(),
                engine=engine,
                published=item.get("publishedDate") or None,
                engines=engines,
            ))
        results = dedupe(results)[:limit]
        answers = [a if isinstance(a, str) else a.get("answer", "") for a in data.get("answers", [])]
        infobox = ""
        if data.get("infoboxes"):
            ib = data["infoboxes"][0]
            infobox = f"{ib.get('infobox', '')}: {ib.get('content', '')}".strip(": ")
        return SearchResponse(query=query, results=results, answers=[a for a in answers if a], infobox=infobox)

    async def health(self) -> dict[str, Any]:
        try:
            r = await self._client.get("/healthz", timeout=5)
            if r.status_code == 404:  # older SearXNG
                r = await self._client.get("/", timeout=5)
            return {"ok": r.status_code < 400, "url": self.base_url}
        except httpx.HTTPError as e:
            return {"ok": False, "url": self.base_url, "error": str(e)}

    async def aclose(self) -> None:
        await self._client.aclose()

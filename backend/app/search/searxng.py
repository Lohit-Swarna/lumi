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

    @property
    def domain(self) -> str:
        return urlparse(self.url).netloc.removeprefix("www.")

    def to_source(self, index: int) -> dict[str, Any]:
        return {"index": index, "title": self.title, "url": self.url, "domain": self.domain, "snippet": self.snippet[:300]}


@dataclass
class SearchResponse:
    query: str
    results: list[SearchResult] = field(default_factory=list)
    answers: list[str] = field(default_factory=list)
    infobox: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {"query": self.query, "results": [asdict(r) for r in self.results], "answers": self.answers, "infobox": self.infobox}


class SearchError(RuntimeError):
    pass


class SearxngClient:
    def __init__(self, base_url: str, *, timeout: float = 10.0, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self._client = httpx.AsyncClient(base_url=self.base_url, timeout=timeout, transport=transport,
                                         headers={"Accept": "application/json"})

    async def search(self, query: str, *, limit: int = 6, language: str = "auto", time_range: str | None = None,
                     categories: str = "general") -> SearchResponse:
        params: dict[str, Any] = {"q": query, "format": "json", "language": language or "auto",
                                  "safesearch": 1, "categories": categories}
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
        data = r.json()
        seen: set[str] = set()
        results: list[SearchResult] = []
        for item in data.get("results", []):
            url = item.get("url") or ""
            if not url.startswith(("http://", "https://")) or url in seen:
                continue
            seen.add(url)
            results.append(SearchResult(
                title=(item.get("title") or url).strip(),
                url=url,
                snippet=(item.get("content") or "").strip(),
                engine=item.get("engine", ""),
                published=item.get("publishedDate"),
            ))
            if len(results) >= limit:
                break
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

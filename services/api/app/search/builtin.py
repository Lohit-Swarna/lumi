"""Built-in web search for the desktop app (``MA_SEARCH_BACKEND=builtin``): no account, key or server.

It asks two public sources directly and merges their results into the same ``SearchResponse`` the
SearXNG client returns, so ranking, page reading, caching and citations work unchanged:

* DuckDuckGo's HTML endpoint (``https://html.duckduckgo.com/html/``), parsed with BeautifulSoup;
* the Wikipedia REST search API (``https://<lang>.wikipedia.org/w/rest.php/v1/search/page``).

Both are queried politely: every request identifies itself with the Lumi user agent, each source gets
at most one request per ``min_interval_s``, and the research pipeline's cache answers repeated
questions without asking again. When a source refuses (DuckDuckGo shows a bot check, a network
blocks it, ...) the other one still answers; only when both fail is a ``SearchError`` raised.
"""
from __future__ import annotations

import asyncio
import html
import logging
import re
import time
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlparse

import httpx
from bs4 import BeautifulSoup

from .searxng import SearchError, SearchResponse, SearchResult

log = logging.getLogger(__name__)

DDG_URL = "https://html.duckduckgo.com/html/"
WIKI_SEARCH = "https://{lang}.wikipedia.org/w/rest.php/v1/search/page"
WIKI_PAGE = "https://{lang}.wikipedia.org/wiki/{key}"
_TAGS = re.compile(r"<[^>]+>")
_SPACE = re.compile(r"\s+")
# DuckDuckGo's safe-search parameter: 1 = strict, -1 = moderate, -2 = off
_DDG_SAFE = {0: "-2", 1: "-1", 2: "1"}
# DuckDuckGo region codes for common languages (anything else: no region)
_DDG_REGION = {"en": "us-en", "de": "de-de", "fr": "fr-fr", "es": "es-es", "it": "it-it", "pt": "br-pt", "nl": "nl-nl",
               "ja": "jp-jp", "ko": "kr-kr", "zh": "cn-zh", "ru": "ru-ru", "pl": "pl-pl", "sv": "se-sv", "tr": "tr-tr",
               "hi": "in-en", "ta": "in-en"}


class BlockedError(SearchError):
    """A source answered with a bot check or refused the request."""


def _text(value: str) -> str:
    return _SPACE.sub(" ", html.unescape(_TAGS.sub("", value or ""))).strip()


def _lang(language: str) -> str:
    code = (language or "").split("-")[0].lower()
    return code if code.isalpha() and 2 <= len(code) <= 3 else "en"


class RateLimiter:
    """At most one call per ``interval`` seconds (callers wait their turn)."""

    def __init__(self, interval: float, clock=time.monotonic, sleep=asyncio.sleep):  # noqa: ANN001
        self.interval = interval
        self.clock = clock
        self.sleep = sleep
        self._next = 0.0
        self._lock = asyncio.Lock()

    async def wait(self) -> None:
        async with self._lock:
            now = self.clock()
            if now < self._next:
                await self.sleep(self._next - now)
                now = self.clock()
            self._next = now + self.interval


def parse_duckduckgo(page: str) -> list[SearchResult]:
    """Organic results of a DuckDuckGo HTML results page (ads are skipped)."""
    soup = BeautifulSoup(page, "lxml")
    if soup.select_one(".anomaly-modal__modal, #challenge-form, form[action*='anomaly']"):
        raise BlockedError("DuckDuckGo asked for a bot check")
    out: list[SearchResult] = []
    for div in soup.select("div.result, div.web-result"):
        classes = div.get("class") or []
        if "result--ad" in classes or "result--no-result" in classes:
            continue
        a = div.select_one("a.result__a")
        if a is None:
            continue
        url = _unwrap_ddg(a.get("href") or "")
        if not url.startswith(("http://", "https://")):
            continue
        if urlparse(url).hostname in ("duckduckgo.com", "www.duckduckgo.com"):
            continue
        snippet_el = div.select_one(".result__snippet")
        out.append(SearchResult(title=_text(a.get_text(" ")) or url, url=url,
                                snippet=_text(snippet_el.get_text(" ")) if snippet_el else "",
                                engine="duckduckgo", engines=["duckduckgo"]))
    seen: set[str] = set()
    unique = []
    for r in out:
        if r.url not in seen:
            seen.add(r.url)
            unique.append(r)
    return unique


def _unwrap_ddg(href: str) -> str:
    """DuckDuckGo links point at ``//duckduckgo.com/l/?uddg=<target>``; return the target."""
    if href.startswith("//"):
        href = "https:" + href
    parsed = urlparse(href)
    if parsed.hostname and parsed.hostname.endswith("duckduckgo.com") and parsed.path.startswith("/l/"):
        target = parse_qs(parsed.query).get("uddg", [""])[0]
        return unquote(target) if target and not target.startswith("http") else target
    return href


def parse_wikipedia(data: dict[str, Any], lang: str) -> list[SearchResult]:
    out: list[SearchResult] = []
    for page in (data.get("pages") or []) if isinstance(data, dict) else []:
        if not isinstance(page, dict) or not page.get("key"):
            continue
        title = str(page.get("title") or page["key"]).strip()
        excerpt = _text(str(page.get("excerpt") or ""))
        desc = _text(str(page.get("description") or ""))
        snippet = f"{desc}. {excerpt}" if desc and excerpt else (excerpt or desc)
        url = WIKI_PAGE.format(lang=lang, key=quote(str(page["key"]).replace(" ", "_"), safe="_()%,:'-"))
        out.append(SearchResult(title=f"{title} - Wikipedia", url=url, snippet=snippet, engine="wikipedia",
                                engines=["wikipedia"]))
    return out


class BuiltinSearchClient:
    name = "builtin"

    def __init__(self, *, user_agent: str = "Lumi/1.0", timeout: float = 10.0, min_interval_s: float = 1.0,
                 transport: httpx.AsyncBaseTransport | None = None, wikipedia_results: int = 3):
        self.user_agent = user_agent
        self.wikipedia_results = wikipedia_results
        self._client = httpx.AsyncClient(timeout=timeout, transport=transport, follow_redirects=True,
                                         headers={"User-Agent": user_agent, "Accept-Language": "en;q=0.8, *;q=0.5"})
        self._ddg_rate = RateLimiter(min_interval_s)
        self._wiki_rate = RateLimiter(min_interval_s)
        self.last_errors: dict[str, str] = {}
        self.blocked_until: dict[str, float] = {}

    def _skip(self, source: str) -> bool:
        return self.blocked_until.get(source, 0.0) > time.monotonic()

    async def _duckduckgo(self, query: str, language: str, safe_search: int) -> list[SearchResult]:
        if self._skip("duckduckgo"):
            raise BlockedError("DuckDuckGo refused recent requests; trying again later")
        await self._ddg_rate.wait()
        form = {"q": query, "kp": _DDG_SAFE.get(safe_search, "-1")}
        region = _DDG_REGION.get(_lang(language)) if language and language != "auto" else None
        if region:
            form["kl"] = region
        r = await self._client.post(DDG_URL, data=form, headers={"Referer": "https://html.duckduckgo.com/"})
        if r.status_code in (202, 403, 429) or r.status_code >= 500:
            raise BlockedError(f"DuckDuckGo answered HTTP {r.status_code}")
        if r.status_code >= 400:
            raise SearchError(f"DuckDuckGo answered HTTP {r.status_code}")
        return parse_duckduckgo(r.text)

    async def _wikipedia(self, query: str, language: str) -> list[SearchResult]:
        if self._skip("wikipedia"):
            raise BlockedError("Wikipedia refused recent requests; trying again later")
        await self._wiki_rate.wait()
        lang = _lang(language if language and language != "auto" else "en")
        r = await self._client.get(WIKI_SEARCH.format(lang=lang), params={"q": query, "limit": self.wikipedia_results})
        if r.status_code in (403, 429):
            raise BlockedError(f"Wikipedia answered HTTP {r.status_code}")
        if r.status_code >= 400:
            raise SearchError(f"Wikipedia answered HTTP {r.status_code}")
        try:
            return parse_wikipedia(r.json(), lang)
        except ValueError as e:
            raise SearchError("Wikipedia returned invalid JSON") from e

    async def search(self, query: str, *, limit: int = 6, language: str = "auto", time_range: str | None = None,
                     categories: str = "general", safe_search: int = 1) -> SearchResponse:
        sources = {"duckduckgo": self._duckduckgo(query, language, safe_search),
                   "wikipedia": self._wikipedia(query, language)}
        got = await asyncio.gather(*sources.values(), return_exceptions=True)
        results: list[SearchResult] = []
        errors: list[str] = []
        for name, res in zip(sources, got):
            if isinstance(res, BaseException):
                msg = str(res) if isinstance(res, SearchError) else f"{name}: {type(res).__name__}"
                errors.append(msg)
                self.last_errors[name] = msg
                if isinstance(res, BlockedError) and not self._skip(name):
                    self.blocked_until[name] = time.monotonic() + 300  # back off for five minutes
                log.info("built-in search: %s failed: %s", name, msg)
                continue
            self.last_errors.pop(name, None)
            results.extend(res)
        if not results and errors:
            raise SearchError("Web search is unavailable right now (" + "; ".join(errors) + ")")
        # web results first, then encyclopedia entries; ranking re-orders them by relevance
        from .ranking import dedupe
        return SearchResponse(query=query, results=dedupe(results)[:max(limit, 1)])

    async def health(self) -> dict[str, Any]:
        # no network call here: the dashboard polls /api/health and the sources must not be hammered
        blocked = [s for s in ("duckduckgo", "wikipedia") if self._skip(s)]
        out: dict[str, Any] = {"ok": len(blocked) < 2, "backend": "builtin", "engines": ["duckduckgo", "wikipedia"]}
        if blocked:
            out["blocked"] = blocked
        if self.last_errors:
            out["error"] = "; ".join(self.last_errors.values())
        return out

    async def aclose(self) -> None:
        await self._client.aclose()

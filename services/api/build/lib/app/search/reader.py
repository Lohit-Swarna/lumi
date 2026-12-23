"""Fetches web pages and extracts their readable text.

Includes a guard against server-side request forgery: URLs that resolve to private,
loopback or link-local addresses are refused, because the URLs come from search results.
"""
from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import socket
from dataclasses import dataclass
from functools import lru_cache
from typing import Any
from urllib.parse import urlparse

import httpx
from bs4 import BeautifulSoup

_DROP_TAGS = ["script", "style", "noscript", "svg", "nav", "footer", "header", "aside", "form", "iframe",
              "button", "figure", "template"]
_NOISE = re.compile(r"(cookie|consent|subscribe|newsletter|advert|promo|sidebar|related|comment|share|social|breadcrumb)", re.I)
MAX_BYTES = 3_000_000
log = logging.getLogger(__name__)


@dataclass
class Page:
    url: str
    title: str
    text: str
    extractor: str = "bs4"  # bs4 | trafilatura | text
    rendered: bool = False


class FetchBlocked(RuntimeError):
    pass


def _is_public_host(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
            return False
    return True


@lru_cache(maxsize=1)
def _trafilatura() -> Any:
    try:
        import trafilatura
        logging.getLogger("trafilatura").setLevel(logging.ERROR)  # it warns about every short page
        return trafilatura
    except Exception:  # noqa: BLE001 - optional dependency
        return None


def trafilatura_available() -> bool:
    return _trafilatura() is not None


def extract_main(html: str, max_chars: int = 6000, url: str | None = None) -> tuple[str, str, str]:
    """Return (title, text, extractor). Uses trafilatura (Apache-2.0) when installed and it finds
    enough text; the BeautifulSoup extractor is the fallback."""
    title, bs_text = extract_text(html, max_chars)
    tf = _trafilatura()
    if tf is not None:
        try:
            text = tf.extract(html, url=url, include_comments=False, include_tables=True, favor_recall=True,
                              deduplicate=True) or ""
        except Exception:  # noqa: BLE001
            text = ""
        text = re.sub(r"[ \t]+", " ", text).strip()
        if len(text) >= min(200, max(40, len(bs_text) // 2)):
            return title, text[:max_chars], "trafilatura"
    return title, bs_text, "bs4"


def extract_text(html: str, max_chars: int = 6000) -> tuple[str, str]:
    """Return (title, main text) for an HTML document."""
    soup = BeautifulSoup(html, "lxml")
    title = soup.title.get_text(" ", strip=True) if soup.title else ""
    og = soup.find("meta", attrs={"property": "og:title"})
    if og and og.get("content"):
        title = og["content"].strip()
    for tag in soup(_DROP_TAGS):
        tag.decompose()
    for tag in soup.find_all(True):
        if tag.attrs is None:
            continue
        ident = " ".join(filter(None, [tag.get("id") or "", " ".join(tag.get("class") or [])]))
        if ident and _NOISE.search(ident) and tag.name not in ("body", "html", "main", "article"):
            tag.decompose()
    root = soup.find("article") or soup.find("main") or soup.find(attrs={"role": "main"}) or soup.body or soup
    blocks: list[str] = []
    for el in root.find_all(["h1", "h2", "h3", "p", "li", "td", "pre", "blockquote", "dd"]):
        txt = re.sub(r"\s+", " ", el.get_text(" ", strip=True))
        if el.name in ("h1", "h2", "h3"):
            if txt:
                blocks.append(f"\n{txt}")
        elif len(txt) >= 40 or (el.name == "li" and len(txt) >= 15):
            blocks.append(txt)
    if not blocks:
        blocks = [re.sub(r"\s+", " ", root.get_text(" ", strip=True))]
    out: list[str] = []
    seen: set[str] = set()
    total = 0
    for b in blocks:
        if b in seen:
            continue
        seen.add(b)
        out.append(b)
        total += len(b)
        if total >= max_chars:
            break
    return title, "\n".join(out).strip()[:max_chars]


class PageRenderer:
    """Renders JavaScript-heavy pages with headless Chromium (Playwright, Apache-2.0).

    Every request the page makes (not just the first URL) goes through the same SSRF guard, and
    images, media and fonts are not loaded. Used only when ``MA_RENDER_JS=true``.
    """

    def __init__(self, *, executable_path: str = "", user_agent: str = "MeetMindAI/1.0", timeout_s: float = 15.0,
                 allow_private: bool = False, max_concurrent: int = 2):
        self.executable_path = executable_path
        self.user_agent = user_agent
        self.timeout_s = timeout_s
        self.allow_private = allow_private
        self._slots = asyncio.Semaphore(max_concurrent)
        self._lock = asyncio.Lock()
        self._pw = None
        self._browser = None
        self._host_ok: dict[str, bool] = {}

    async def _ensure(self):  # noqa: ANN202
        async with self._lock:
            if self._browser is None:
                from playwright.async_api import async_playwright
                self._pw = await async_playwright().start()
                kwargs: dict[str, Any] = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage"]}
                if self.executable_path:
                    kwargs["executable_path"] = self.executable_path
                self._browser = await self._pw.chromium.launch(**kwargs)
        return self._browser

    async def _allowed(self, url: str) -> bool:
        parsed = urlparse(url)
        if parsed.scheme in ("data", "blob", "about"):
            return True
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        if self.allow_private:
            return True
        host = parsed.hostname
        if host not in self._host_ok:
            self._host_ok[host] = await asyncio.to_thread(_is_public_host, host)
        return self._host_ok[host]

    async def render(self, url: str) -> str:
        """Return the rendered HTML of ``url``. Raises FetchBlocked for non-public addresses."""
        if not await self._allowed(url):
            raise FetchBlocked(f"refusing to render non-public address: {urlparse(url).hostname}")
        async with self._slots:
            browser = await self._ensure()
            context = await browser.new_context(user_agent=self.user_agent, java_script_enabled=True,
                                                service_workers="block", accept_downloads=False)
            try:
                async def guard(route):  # noqa: ANN001
                    req = route.request
                    if req.resource_type in ("image", "media", "font") or not await self._allowed(req.url):
                        await route.abort()
                    else:
                        await route.continue_()
                await context.route("**/*", guard)
                page = await context.new_page()
                await page.goto(url, wait_until="domcontentloaded", timeout=self.timeout_s * 1000)
                try:
                    await page.wait_for_load_state("networkidle", timeout=min(5000, self.timeout_s * 1000))
                except Exception:  # noqa: BLE001 - long-polling pages never go idle
                    pass
                if not await self._allowed(page.url):
                    raise FetchBlocked("rendered page redirected to a non-public address")
                return await page.content()
            finally:
                await context.close()

    async def aclose(self) -> None:
        try:
            if self._browser is not None:
                await self._browser.close()
            if self._pw is not None:
                await self._pw.stop()
        except Exception:  # noqa: BLE001
            pass
        self._browser = self._pw = None


class PageReader:
    def __init__(self, *, timeout: float = 10.0, user_agent: str = "MeetMindAI/1.0", max_chars: int = 6000,
                 allow_private: bool = False, transport: httpx.AsyncBaseTransport | None = None,
                 renderer: PageRenderer | None = None, render_min_chars: int = 400):
        self.max_chars = max_chars
        self.allow_private = allow_private
        self.renderer = renderer
        self.render_min_chars = render_min_chars
        self._client = httpx.AsyncClient(timeout=timeout, follow_redirects=True, transport=transport,
                                         headers={"User-Agent": user_agent, "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9"})

    async def _check(self, url: str) -> None:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise FetchBlocked(f"unsupported URL: {url}")
        if not self.allow_private:
            ok = await asyncio.to_thread(_is_public_host, parsed.hostname)
            if not ok:
                raise FetchBlocked(f"refusing to fetch non-public address: {parsed.hostname}")

    async def read(self, url: str) -> Page:
        await self._check(url)
        async with self._client.stream("GET", url) as r:
            r.raise_for_status()
            await self._check(str(r.url))  # after redirects
            ctype = r.headers.get("content-type", "")
            if not any(t in ctype for t in ("html", "text/plain", "xml")) and ctype:
                raise FetchBlocked(f"unsupported content type {ctype}")
            body = bytearray()
            async for chunk in r.aiter_bytes():
                body.extend(chunk)
                if len(body) > MAX_BYTES:
                    break
            encoding = r.encoding or "utf-8"
        html = body.decode(encoding, errors="replace")
        final_url = str(r.url)
        if "html" in ctype or "<html" in html[:2000].lower():
            title, text, extractor = extract_main(html, self.max_chars, final_url)
        else:
            return Page(url=url, title="", text=re.sub(r"\s+", " ", html)[: self.max_chars], extractor="text")
        page = Page(url=url, title=title, text=text, extractor=extractor)
        if self.renderer is not None and len(text) < self.render_min_chars:
            try:
                rendered = await self.renderer.render(final_url)
                r_title, r_text, r_extractor = extract_main(rendered, self.max_chars, final_url)
                if len(r_text) > len(text):
                    page = Page(url=url, title=r_title or title, text=r_text, extractor=r_extractor, rendered=True)
            except Exception as e:  # noqa: BLE001
                log.info("rendering %s failed: %s", urlparse(final_url).hostname, type(e).__name__)
        return page

    async def read_many(self, urls: list[str]) -> dict[str, Page]:
        async def one(u: str) -> tuple[str, Page | None]:
            try:
                return u, await self.read(u)
            except Exception:  # noqa: BLE001 - a dead link must not sink the answer
                return u, None
        pairs = await asyncio.gather(*(one(u) for u in urls))
        return {u: p for u, p in pairs if p is not None and p.text}

    async def aclose(self) -> None:
        await self._client.aclose()
        if self.renderer is not None:
            await self.renderer.aclose()

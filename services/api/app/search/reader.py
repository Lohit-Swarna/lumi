"""Fetches web pages and extracts their readable text.

Includes a guard against server-side request forgery: URLs that resolve to private,
loopback or link-local addresses are refused, because the URLs come from search results.
"""
from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx
from bs4 import BeautifulSoup

_DROP_TAGS = ["script", "style", "noscript", "svg", "nav", "footer", "header", "aside", "form", "iframe",
              "button", "figure", "template"]
_NOISE = re.compile(r"(cookie|consent|subscribe|newsletter|advert|promo|sidebar|related|comment|share|social|breadcrumb)", re.I)
MAX_BYTES = 3_000_000


@dataclass
class Page:
    url: str
    title: str
    text: str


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


class PageReader:
    def __init__(self, *, timeout: float = 10.0, user_agent: str = "OpenMeetAssistant/1.0", max_chars: int = 6000,
                 allow_private: bool = False, transport: httpx.AsyncBaseTransport | None = None):
        self.max_chars = max_chars
        self.allow_private = allow_private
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
        if "html" in ctype or "<html" in html[:2000].lower():
            title, text = extract_text(html, self.max_chars)
        else:
            title, text = "", re.sub(r"\s+", " ", html)[: self.max_chars]
        return Page(url=url, title=title, text=text)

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

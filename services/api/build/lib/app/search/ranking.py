"""Deduplication and ranking of web search results.

The score (0..1) combines: overlap of query terms with the title, snippet and page text; how many
search engines returned the same URL (agreement); freshness, when a publication date is known; and
SearXNG's own order. The final order also favours domain diversity, so three pages from the same
site don't crowd out other sources.
"""
from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from .searxng import SearchResult

_TRACKING = re.compile(r"^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_[ce]id|ref|ref_src|igshid|_hsenc|_hsmi|yclid)$", re.I)
_WORD = re.compile(r"[\w][\w'+.-]*", re.U)
_STOP = set("""a an and are as at be by can could did do does for from has have how i in is it its me my of on or our
please show tell that the their them there these this to us was we were what when where which who whom why will with
you your about latest current find search look up give explain""".split())

W_TITLE, W_SNIPPET, W_CONTENT, W_AGREE, W_FRESH, W_POS = 0.32, 0.22, 0.16, 0.12, 0.06, 0.12
DOMAIN_PENALTY = 0.7  # each further result from an already-chosen domain is multiplied by this


def normalize_url(url: str) -> str:
    """Canonical form for deduplication: lower-case host without www, no fragment, no tracking params,
    sorted query, no trailing slash, http and https treated alike."""
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return url.strip()
    host = (parts.hostname or "").lower().removeprefix("www.")
    port = parts.port
    if port and port not in (80, 443):
        host = f"{host}:{port}"
    path = re.sub(r"/{2,}", "/", parts.path or "/")
    if len(path) > 1:
        path = path.rstrip("/")
    query = urlencode(sorted((k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if not _TRACKING.match(k)))
    return urlunsplit(("https", host, path, query, ""))


def dedupe(results: list[SearchResult]) -> list[SearchResult]:
    """Merge results that point to the same page, keeping the first position and pooling engines."""
    by_key: dict[str, SearchResult] = {}
    order: list[str] = []
    for r in results:
        key = normalize_url(r.url)
        if key not in by_key:
            by_key[key] = r
            r.engines = list(dict.fromkeys(r.engines or ([r.engine] if r.engine else [])))
            order.append(key)
            continue
        kept = by_key[key]
        for e in (r.engines or ([r.engine] if r.engine else [])):
            if e and e not in kept.engines:
                kept.engines.append(e)
        if len(r.snippet) > len(kept.snippet):
            kept.snippet = r.snippet
        if len(kept.title) < 8 and len(r.title) > len(kept.title):
            kept.title = r.title
        if not kept.published and r.published:
            kept.published = r.published
        if not kept.content and r.content:
            kept.content = r.content
    return [by_key[k] for k in order]


def terms(text: str) -> set[str]:
    return {w.lower().strip(".'") for w in _WORD.findall(text or "") if w.lower().strip(".'") not in _STOP and len(w) > 1}


def _overlap(q: set[str], text: str) -> float:
    if not q or not text:
        return 0.0
    t = terms(text)
    hits = sum(1 for w in q if w in t or any(x.startswith(w) and len(w) >= 4 for x in t))
    return hits / len(q)


def _parse_date(value: str | None) -> datetime | None:
    if not value:
        return None
    v = str(value).strip().replace("Z", "+00:00")
    for fn in (datetime.fromisoformat, lambda s: datetime.strptime(s[:10], "%Y-%m-%d")):
        try:
            d = fn(v)
            return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            continue
    return None


def freshness(published: str | None, now: datetime | None = None) -> float | None:
    """1.0 for today, ~0.5 after six months, decaying; None when unknown."""
    d = _parse_date(published)
    if d is None:
        return None
    now = now or datetime.now(timezone.utc)
    age_days = max(0.0, (now - d).total_seconds() / 86400)
    return math.exp(-age_days / 260.0)


def score_result(r: SearchResult, query_terms: set[str], position: int, total: int, now: datetime | None = None) -> float:
    title = _overlap(query_terms, r.title)
    snippet = _overlap(query_terms, r.snippet)
    content = _overlap(query_terms, r.content[:20000]) if r.content else 0.0
    agree = min(len(r.engines or []), 3) / 3.0
    fresh = freshness(r.published, now)
    pos = 1.0 - (position / max(1, total))
    weights = W_TITLE + W_SNIPPET + W_AGREE + W_POS + (W_CONTENT if r.content else 0) + (W_FRESH if fresh is not None else 0)
    total_score = (W_TITLE * title + W_SNIPPET * snippet + W_AGREE * agree + W_POS * pos
                   + (W_CONTENT * content if r.content else 0) + (W_FRESH * fresh if fresh is not None else 0))
    return max(0.0, min(1.0, total_score / weights))


def rank(results: list[SearchResult], query: str, now: datetime | None = None) -> list[SearchResult]:
    """Score every result and return them in final order (score with domain diversity)."""
    q = terms(query)
    n = len(results)
    for i, r in enumerate(results):
        r.score = round(score_result(r, q, i, n, now), 4)
    remaining = list(results)
    chosen: list[SearchResult] = []
    per_domain: dict[str, int] = {}
    while remaining:
        best = max(remaining, key=lambda r: r.score * (DOMAIN_PENALTY ** per_domain.get(r.domain, 0)))
        remaining.remove(best)
        chosen.append(best)
        per_domain[best.domain] = per_domain.get(best.domain, 0) + 1
    return chosen

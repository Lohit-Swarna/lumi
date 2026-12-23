"""Search result caches: an in-process TTL+LRU cache (default) and a Redis cache (``MA_REDIS_URL``).

Only search *results* (titles, URLs, snippets) are cached, keyed by a hash of the query and
options, never meeting audio or transcripts.
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from collections import OrderedDict
from typing import Any, Callable

log = logging.getLogger(__name__)


def cache_key(query: str, **opts: Any) -> str:
    norm = " ".join(query.lower().split())
    raw = json.dumps({"q": norm, **opts}, sort_keys=True)
    return "meetmind:search:" + hashlib.sha256(raw.encode()).hexdigest()[:32]


class SearchCache:
    name = "none"

    async def get(self, key: str) -> dict[str, Any] | None:
        return None

    async def set(self, key: str, value: dict[str, Any], ttl_s: int) -> None:
        return None

    async def clear(self) -> None:
        return None

    async def health(self) -> dict[str, Any]:
        return {"ok": True, "backend": self.name}

    async def aclose(self) -> None:
        return None


class MemoryCache(SearchCache):
    name = "memory"

    def __init__(self, max_items: int = 256, clock: Callable[[], float] = time.monotonic):
        self.max_items = max_items
        self.clock = clock
        self._data: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()

    async def get(self, key: str) -> dict[str, Any] | None:
        item = self._data.get(key)
        if item is None:
            return None
        expires, value = item
        if expires <= self.clock():
            self._data.pop(key, None)
            return None
        self._data.move_to_end(key)
        return json.loads(json.dumps(value))  # a copy, so callers can't mutate the cache

    async def set(self, key: str, value: dict[str, Any], ttl_s: int) -> None:
        if ttl_s <= 0:
            return
        self._data[key] = (self.clock() + ttl_s, json.loads(json.dumps(value)))
        self._data.move_to_end(key)
        while len(self._data) > self.max_items:
            self._data.popitem(last=False)

    async def clear(self) -> None:
        self._data.clear()

    def __len__(self) -> int:
        return len(self._data)

    async def health(self) -> dict[str, Any]:
        return {"ok": True, "backend": self.name, "items": len(self._data)}


class RedisCache(SearchCache):
    """Shared cache in Redis (redis-py, MIT). Failures are logged and treated as cache misses."""

    name = "redis"

    def __init__(self, url: str, client: Any = None):
        self.url = url
        if client is None:
            import redis.asyncio as aioredis
            client = aioredis.from_url(url, socket_timeout=2, socket_connect_timeout=2)
        self.client = client

    async def get(self, key: str) -> dict[str, Any] | None:
        try:
            raw = await self.client.get(key)
        except Exception as e:  # noqa: BLE001
            log.warning("redis cache get failed: %s", type(e).__name__)
            return None
        if raw is None:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            return None

    async def set(self, key: str, value: dict[str, Any], ttl_s: int) -> None:
        if ttl_s <= 0:
            return
        try:
            await self.client.set(key, json.dumps(value), ex=int(ttl_s))
        except Exception as e:  # noqa: BLE001
            log.warning("redis cache set failed: %s", type(e).__name__)

    async def clear(self) -> None:
        try:
            async for k in self.client.scan_iter(match="meetmind:search:*"):
                await self.client.delete(k)
        except Exception as e:  # noqa: BLE001
            log.warning("redis cache clear failed: %s", type(e).__name__)

    async def health(self) -> dict[str, Any]:
        try:
            await self.client.ping()
            return {"ok": True, "backend": self.name}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "backend": self.name, "error": type(e).__name__}

    async def aclose(self) -> None:
        try:
            await self.client.aclose()
        except Exception:  # noqa: BLE001
            pass


def build_cache(redis_url: str = "", max_items: int = 256) -> SearchCache:
    if redis_url:
        try:
            return RedisCache(redis_url)
        except Exception as e:  # noqa: BLE001
            log.warning("cannot use Redis cache (%s); falling back to memory", type(e).__name__)
    return MemoryCache(max_items)

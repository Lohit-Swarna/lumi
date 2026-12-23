"""Model management against a local Ollama server: list installed models and pull new ones."""
from __future__ import annotations

import json
from typing import Any, AsyncIterator

import httpx


class OllamaAdminError(RuntimeError):
    pass


class OllamaAdmin:
    def __init__(self, base_url: str, *, transport: httpx.AsyncBaseTransport | None = None, timeout: float = 10.0):
        self.base_url = base_url.rstrip("/")
        self._client = httpx.AsyncClient(base_url=self.base_url, transport=transport,
                                         timeout=httpx.Timeout(timeout, read=None))

    async def tags(self) -> list[dict[str, Any]]:
        try:
            r = await self._client.get("/api/tags", timeout=10)
            r.raise_for_status()
            data = r.json()
        except (httpx.HTTPError, ValueError) as e:
            raise OllamaAdminError(f"cannot list Ollama models at {self.base_url}: {type(e).__name__}") from e
        return [{"name": m.get("name", ""), "size": int(m.get("size") or 0), "modified_at": m.get("modified_at")}
                for m in data.get("models", []) if isinstance(m, dict)]

    async def pull(self, name: str) -> AsyncIterator[dict[str, Any]]:
        """Yield Ollama's progress objects: {"status", "digest"?, "completed"?, "total"?}."""
        try:
            async with self._client.stream("POST", "/api/pull", json={"model": name, "stream": True}) as r:
                if r.status_code >= 400:
                    body = (await r.aread()).decode(errors="replace")[:300]
                    raise OllamaAdminError(f"Ollama returned {r.status_code}: {body}")
                async for line in r.aiter_lines():
                    if not line.strip():
                        continue
                    try:
                        item = json.loads(line)
                    except ValueError:
                        continue
                    if item.get("error"):
                        raise OllamaAdminError(str(item["error"])[:300])
                    yield item
        except httpx.HTTPError as e:
            raise OllamaAdminError(f"cannot reach Ollama at {self.base_url}: {type(e).__name__}") from e

    async def aclose(self) -> None:
        await self._client.aclose()

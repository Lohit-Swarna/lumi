"""Client for a local Ollama server (https://github.com/ollama/ollama, MIT)."""
from __future__ import annotations

import base64
import json
import re
from typing import Any, AsyncIterator

import httpx

from .base import LLM, LLMError, Message, VisionUnavailable, clean_output

_NO_VISION = re.compile(r"does not support (images|vision)|image input|vision|multimodal|missing.*projector", re.I)


class OllamaLLM(LLM):
    name = "ollama"

    def __init__(self, base_url: str, model: str, *, timeout: float = 120.0, temperature: float = 0.3,
                 num_ctx: int = 8192, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.temperature = temperature
        self.num_ctx = num_ctx
        self._client = httpx.AsyncClient(base_url=self.base_url, timeout=timeout, transport=transport)

    def _payload(self, messages: list[Message], temperature: float | None, max_tokens: int | None,
                 json_mode: bool, stream: bool) -> dict[str, Any]:
        options: dict[str, Any] = {
            "temperature": self.temperature if temperature is None else temperature,
            "num_ctx": self.num_ctx,
        }
        if max_tokens:
            options["num_predict"] = max_tokens
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "stream": stream,
            "options": options,
            "think": False,  # hybrid reasoning models (e.g. Qwen3): answer directly, it's a live call
            "keep_alive": "30m",
        }
        if json_mode:
            payload["format"] = "json"
        return payload

    async def chat(self, messages: list[Message], *, temperature: float | None = None,
                   max_tokens: int | None = None, json_mode: bool = False) -> str:
        payload = self._payload(messages, temperature, max_tokens, json_mode, stream=False)
        try:
            r = await self._client.post("/api/chat", json=payload)
            if r.status_code == 400 and "think" in r.text:
                payload.pop("think", None)  # older Ollama or non-thinking model
                r = await self._client.post("/api/chat", json=payload)
            r.raise_for_status()
        except httpx.HTTPStatusError as e:
            raise LLMError(f"Ollama returned {e.response.status_code}: {e.response.text[:300]}") from e
        except httpx.HTTPError as e:
            raise LLMError(f"cannot reach Ollama at {self.base_url}: {e}") from e
        data = r.json()
        return clean_output(data.get("message", {}).get("content", ""))

    def supports_vision(self) -> bool:
        return True  # Ollama answers with an error for text-only models; see describe_image

    async def describe_image(self, image: bytes, mime: str, *, system: str, prompt: str,
                             max_tokens: int = 300) -> str:
        """Ollama's chat API takes pictures as base64 strings in the message's ``images`` field."""
        messages = [{"role": "system", "content": system},
                    {"role": "user", "content": prompt, "images": [base64.b64encode(image).decode()]}]
        payload = self._payload(messages, 0.2, max_tokens, False, stream=False)  # type: ignore[arg-type]
        try:
            r = await self._client.post("/api/chat", json=payload)
            if r.status_code == 400 and "think" in r.text and not _NO_VISION.search(r.text):
                payload.pop("think", None)
                r = await self._client.post("/api/chat", json=payload)
        except httpx.HTTPError as e:
            raise LLMError(f"cannot reach Ollama at {self.base_url}: {e}") from e
        if r.status_code >= 400:
            if _NO_VISION.search(r.text or ""):
                raise VisionUnavailable(f"the model {self.model} can't look at pictures")
            raise LLMError(f"Ollama returned {r.status_code}: {r.text[:300]}")
        return clean_output(r.json().get("message", {}).get("content", ""))

    async def stream(self, messages: list[Message], **kw: Any) -> AsyncIterator[str]:
        payload = self._payload(messages, kw.get("temperature"), kw.get("max_tokens"), kw.get("json_mode", False), True)
        try:
            async with self._client.stream("POST", "/api/chat", json=payload) as r:
                r.raise_for_status()
                in_think = False
                async for line in r.aiter_lines():
                    if not line.strip():
                        continue
                    chunk = json.loads(line)
                    piece = chunk.get("message", {}).get("content", "")
                    if "<think>" in piece:
                        in_think = True
                    if in_think:
                        if "</think>" in piece:
                            in_think = False
                            piece = piece.split("</think>", 1)[1]
                        else:
                            continue
                    if piece:
                        yield piece
                    if chunk.get("done"):
                        break
        except httpx.HTTPError as e:
            raise LLMError(f"Ollama stream failed: {e}") from e

    async def health(self) -> dict[str, Any]:
        try:
            r = await self._client.get("/api/tags", timeout=5)
            r.raise_for_status()
            models = [m.get("name") for m in r.json().get("models", [])]
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": str(e), "model": self.model}
        have = any(m == self.model or m.split(":")[0] == self.model for m in models) or \
            any(m == f"{self.model}:latest" for m in models)
        return {"ok": have, "model": self.model, "available_models": models,
                **({} if have else {"error": f"model '{self.model}' not pulled; run: ollama pull {self.model}"})}

    async def aclose(self) -> None:
        await self._client.aclose()

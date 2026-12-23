"""Client for OpenAI-compatible chat servers: the bundled llama.cpp ``llama-server`` (MIT) and any other
server that speaks ``/v1/chat/completions`` and ``/v1/embeddings``.

Qwen3 is a hybrid reasoning model: thinking is switched off per request with
``chat_template_kwargs: {"enable_thinking": false}`` (llama-server applies it to the model's Jinja
chat template), and any ``<think>`` block that still comes back is removed, also while streaming.
"""
from __future__ import annotations

import json
from typing import Any, AsyncIterator, Awaitable, Callable

import httpx

from .base import LLM, LLMError, Message, clean_output

# Returns the server's base URL (".../v1" is appended when missing). Used by the llama.cpp runtime,
# which starts the server on demand and may move it to another port after a restart.
BaseUrlProvider = Callable[[], Awaitable[str]]


def _v1(url: str) -> str:
    url = url.rstrip("/")
    return url if url.endswith("/v1") else url + "/v1"


class ThinkFilter:
    """Drops ``<think>...</think>`` from a stream of text pieces, even when a tag is split across pieces."""

    OPEN, CLOSE = "<think>", "</think>"

    def __init__(self) -> None:
        self.inside = False
        self.buf = ""

    def feed(self, piece: str) -> str:
        self.buf += piece
        out: list[str] = []
        while self.buf:
            tag = self.CLOSE if self.inside else self.OPEN
            i = self.buf.find(tag)
            if i >= 0:
                if not self.inside:
                    out.append(self.buf[:i])
                self.buf = self.buf[i + len(tag):]
                self.inside = not self.inside
                continue
            # keep a possible partial tag at the end for the next piece
            keep = 0
            for k in range(min(len(tag) - 1, len(self.buf)), 0, -1):
                if tag.startswith(self.buf[-k:]):
                    keep = k
                    break
            emit, self.buf = (self.buf[:-keep], self.buf[-keep:]) if keep else (self.buf, "")
            if not self.inside:
                out.append(emit)
            break
        return "".join(out)

    def flush(self) -> str:
        rest, self.buf = ("" if self.inside else self.buf), ""
        return rest


class OpenAICompatLLM(LLM):
    name = "openai-compatible"

    def __init__(self, base_url: str | BaseUrlProvider, model: str = "local", *, api_key: str = "",
                 timeout: float = 120.0, temperature: float = 0.3, disable_thinking: bool = True,
                 transport: httpx.AsyncBaseTransport | None = None, name: str | None = None,
                 health_fn: Callable[[], Awaitable[dict[str, Any]]] | None = None):
        self._base = base_url
        self.model = model
        self.temperature = temperature
        self.disable_thinking = disable_thinking
        self._health_fn = health_fn
        if name:
            self.name = name
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        # the local runtime listens on loopback: never send that through a proxy from the environment
        self._client = httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=10.0), transport=transport,
                                         headers=headers, trust_env=isinstance(base_url, str))
        self._json_mode_ok = True  # set to False when the server rejects response_format once

    async def base_url(self) -> str:
        base = self._base if isinstance(self._base, str) else await self._base()
        return _v1(base)

    def _payload(self, messages: list[Message], temperature: float | None, max_tokens: int | None,
                 json_mode: bool, stream: bool) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "temperature": self.temperature if temperature is None else temperature,
            "stream": stream,
        }
        if max_tokens:
            payload["max_tokens"] = max_tokens
        if self.disable_thinking:
            payload["chat_template_kwargs"] = {"enable_thinking": False}
        if json_mode and self._json_mode_ok:
            payload["response_format"] = {"type": "json_object"}
        return payload

    async def chat(self, messages: list[Message], *, temperature: float | None = None,
                   max_tokens: int | None = None, json_mode: bool = False) -> str:
        url = await self.base_url() + "/chat/completions"
        payload = self._payload(messages, temperature, max_tokens, json_mode, stream=False)
        try:
            r = await self._client.post(url, json=payload)
            if r.status_code == 400 and "response_format" in payload:
                # some models/builds can't build a JSON grammar; the prompts ask for JSON anyway and
                # parse_json() tolerates chatter around it
                self._json_mode_ok = False
                payload.pop("response_format")
                r = await self._client.post(url, json=payload)
            if r.status_code == 400 and "chat_template_kwargs" in payload and "chat_template_kwargs" in r.text:
                payload.pop("chat_template_kwargs")
                r = await self._client.post(url, json=payload)
            r.raise_for_status()
            data = r.json()
        except httpx.HTTPStatusError as e:
            raise LLMError(f"the language model returned {e.response.status_code}: {e.response.text[:300]}") from e
        except httpx.HTTPError as e:
            raise LLMError(f"cannot reach the language model: {type(e).__name__}") from e
        except ValueError as e:
            raise LLMError("the language model returned invalid JSON") from e
        try:
            msg = data["choices"][0]["message"]
        except (KeyError, IndexError, TypeError) as e:
            raise LLMError("unexpected reply from the language model") from e
        return clean_output(msg.get("content") or "")

    async def stream(self, messages: list[Message], **kw: Any) -> AsyncIterator[str]:
        url = await self.base_url() + "/chat/completions"
        payload = self._payload(messages, kw.get("temperature"), kw.get("max_tokens"), kw.get("json_mode", False), True)
        think = ThinkFilter()
        try:
            async with self._client.stream("POST", url, json=payload) as r:
                if r.status_code >= 400:
                    body = (await r.aread()).decode(errors="replace")[:300]
                    raise LLMError(f"the language model returned {r.status_code}: {body}")
                async for line in r.aiter_lines():
                    line = line.strip()
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                        delta = chunk["choices"][0].get("delta") or {}
                    except (ValueError, KeyError, IndexError, TypeError):
                        continue
                    piece = think.feed(delta.get("content") or "")
                    if piece:
                        yield piece
            rest = think.flush()
            if rest:
                yield rest
        except httpx.HTTPError as e:
            raise LLMError(f"language model stream failed: {type(e).__name__}") from e

    async def health(self) -> dict[str, Any]:
        if self._health_fn is not None:
            return await self._health_fn()
        try:
            url = await self.base_url()
            r = await self._client.get(url + "/models", timeout=5)
            r.raise_for_status()
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "model": self.model, "error": type(e).__name__}
        return {"ok": True, "model": self.model}

    async def aclose(self) -> None:
        await self._client.aclose()

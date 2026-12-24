from __future__ import annotations

import json
import re
from abc import ABC, abstractmethod
from typing import Any, AsyncIterator

Message = dict[str, str]

_THINK_RE = re.compile(r"<think>.*?</think>", re.S | re.I)


class LLMError(RuntimeError):
    pass


class VisionUnavailable(LLMError):
    """The language model in use can't look at pictures (no vision model / no ``--mmproj`` projector)."""


def clean_output(text: str) -> str:
    """Remove reasoning blocks that some open models emit."""
    text = _THINK_RE.sub("", text)
    if "<think>" in text:  # unterminated block
        text = text.split("</think>")[-1] if "</think>" in text else text.split("<think>")[0]
    return text.strip()


def parse_json(text: str) -> Any:
    """Parse the first JSON object/array in a model reply, tolerating code fences and chatter."""
    text = clean_output(text)
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if fence:
        text = fence.group(1)
    for opener, closer in (("{", "}"), ("[", "]")):
        start = text.find(opener)
        end = text.rfind(closer)
        if start != -1 and end > start:
            try:
                return json.loads(text[start : end + 1])
            except json.JSONDecodeError:
                continue
    raise LLMError(f"model did not return JSON: {text[:200]!r}")


class LLM(ABC):
    name: str = "llm"

    @abstractmethod
    async def chat(
        self,
        messages: list[Message],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        json_mode: bool = False,
    ) -> str: ...

    async def stream(self, messages: list[Message], **kw: Any) -> AsyncIterator[str]:
        yield await self.chat(messages, **kw)

    #: False when the backend certainly can't take images; True when it may (the server decides).
    def supports_vision(self) -> bool:
        return False

    async def describe_image(self, image: bytes, mime: str, *, system: str, prompt: str,
                             max_tokens: int = 300) -> str:
        """One vision request: ``system`` + ``prompt`` + the picture. Raises :class:`VisionUnavailable`
        when the model can't see images (backends override this)."""
        raise VisionUnavailable("this language model can't look at pictures")

    async def health(self) -> dict[str, Any]:
        return {"ok": True}

    async def aclose(self) -> None:  # pragma: no cover - trivial
        return None

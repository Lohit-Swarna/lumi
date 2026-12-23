"""A deterministic stand-in for an LLM, used by tests and by ``MA_LLM_BACKEND=fake`` demos.

It recognises the task marker that every prompt in :mod:`app.agent.prompts` carries and
returns a plausible, well-formed reply without any model weights.
"""
from __future__ import annotations

import json
import re
from typing import Any, Callable

from .base import LLM, Message

Handler = Callable[[list[Message]], str]


class FakeLLM(LLM):
    name = "fake"

    def __init__(self, handler: Handler | None = None):
        self.handler = handler
        self.calls: list[list[Message]] = []

    async def chat(self, messages: list[Message], *, temperature: float | None = None,
                   max_tokens: int | None = None, json_mode: bool = False) -> str:
        self.calls.append(messages)
        if self.handler:
            return self.handler(messages)
        system = messages[0]["content"] if messages else ""
        user = messages[-1]["content"] if messages else ""
        task = _task(system)
        if task == "route":
            q = _field(user, "Question")
            needs = bool(re.search(r"\b(latest|today|current|news|price|weather|who|what|when|where|how many|search|look up)\b", q, re.I))
            return json.dumps({"action": "search" if needs else "answer", "query": q.strip(" ?.") , "language": "en"})
        if task == "answer":
            sources = re.findall(r"^\[(\d+)\] (.+?)\n.*?\n(.+?)$", user, re.M)
            if sources:
                n, title, snippet = sources[0]
                first = re.split(r"(?<=[.!?])\s+", snippet.strip())[0]
                return f"{first[:180].rstrip('.')} [{n}]."
            return "I don't have enough information to answer that yet."
        if task == "translate":
            target = _field(system, "Target language") or "en"
            return f"[{target}] {_field(user, 'Text')}"
        if task == "summary":
            return json.dumps({
                "title": "Meeting summary",
                "overview": "The participants discussed the agenda.",
                "key_points": ["Discussion took place."],
                "decisions": [],
                "action_items": [],
                "open_questions": [],
            })
        if task == "rolling_summary":
            return "Running summary: " + user[-200:]
        return "OK"

    async def health(self) -> dict[str, Any]:
        return {"ok": True, "model": "fake (no model weights; demo/test mode)"}


def _task(system: str) -> str:
    m = re.search(r"###\s*task:\s*([a-z_]+)", system)
    return m.group(1) if m else ""


def _field(text: str, name: str) -> str:
    m = re.search(rf"^{re.escape(name)}:\s*(.*)$", text, re.M)
    return m.group(1).strip() if m else ""

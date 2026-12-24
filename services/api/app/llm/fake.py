"""A deterministic stand-in for an LLM, used by tests and by ``MA_LLM_BACKEND=fake`` demos.

It recognises the task marker that every prompt in :mod:`app.agent.prompts` carries and
returns a plausible, well-formed reply without any model weights.
"""
from __future__ import annotations

import json
import re
from typing import Any, Callable

from .base import LLM, Message, VisionUnavailable

SCREEN_DESCRIPTION = ("The shared screen shows a slide titled \"Q3 roadmap\" with three bullet points: "
                      "launch in Lisbon, hire two engineers and cut costs by 10%.")

Handler = Callable[[list[Message]], str]


class FakeLLM(LLM):
    name = "fake"

    def __init__(self, handler: Handler | None = None, *, vision: bool = True,
                 screen_description: str = SCREEN_DESCRIPTION):
        self.handler = handler
        self.calls: list[list[Message]] = []
        self.vision = vision
        self.screen_description = screen_description
        self.images: list[tuple[int, str]] = []  # (bytes, mime) of pictures it was shown

    def supports_vision(self) -> bool:
        return self.vision

    async def describe_image(self, image: bytes, mime: str, *, system: str, prompt: str,
                             max_tokens: int = 300) -> str:
        if not self.vision:
            raise VisionUnavailable("the fake model has no vision")
        self.images.append((len(image), mime))
        self.calls.append([{"role": "system", "content": system}, {"role": "user", "content": prompt}])
        return self.screen_description

    async def chat(self, messages: list[Message], *, temperature: float | None = None,
                   max_tokens: int | None = None, json_mode: bool = False) -> str:
        self.calls.append(messages)
        if self.handler:
            return self.handler(messages)
        from ..agent.untrusted import unwrap
        system = messages[0]["content"] if messages else ""
        user = unwrap(messages[-1]["content"]) if messages else ""  # the stand-in reads the data inside blocks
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
        if task == "action_items":
            return json.dumps({"items": _fake_action_items(_section(user, "Recent transcript"))})
        if task == "artifact_doc":
            return json.dumps(_fake_doc(user))
        if task == "artifact_board":
            return json.dumps(_fake_board(user))
        if task == "memory_answer":
            return _fake_memory_answer(user)
        return "OK"

    async def health(self) -> dict[str, Any]:
        return {"ok": True, "model": "fake (no model weights; demo/test mode)"}


def _task(system: str) -> str:
    m = re.search(r"###\s*task:\s*([a-z_]+)", system)
    return m.group(1) if m else ""


def _field(text: str, name: str) -> str:
    m = re.search(rf"^{re.escape(name)}:\s*(.*)$", text, re.M)
    return m.group(1).strip() if m else ""


# ---------------------------------------------------------------- v3 tasks (deterministic stand-ins)
_DAYS = r"(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|next week|end of (?:the )?(?:day|week|month))"
_COMMIT = re.compile(r"\b(i'll|i will|we'll|we will|will you|can you|could you|please|needs? to|action item|let's|todo)\b", re.I)
_LINE = re.compile(r"^([^:\n]{1,60}):\s*(.+)$")
_WORD = re.compile(r"[a-z0-9]{3,}")
_STOPWORDS = {"the", "and", "what", "when", "who", "how", "did", "does", "was", "were", "are", "for", "with", "that",
              "this", "about", "our", "you", "your", "have", "has", "had", "from", "they", "there", "which", "will"}


def _section(text: str, heading: str) -> str:
    m = re.search(rf"^{re.escape(heading)}[^\n]*:\n(.*?)(?:\n\n[A-Z][^\n]*:\n|\Z)", text, re.S | re.M)
    return m.group(1) if m else ""


def _lines(text: str) -> list[tuple[str, str]]:
    out = []
    for raw in text.splitlines():
        m = _LINE.match(raw.strip())
        if m and "(AI)" not in m.group(1):
            out.append((m.group(1).strip(), m.group(2).strip()))
    return out


def _fake_action_items(transcript: str) -> list[dict[str, str]]:
    items = []
    for speaker, text in _lines(transcript):
        if not _COMMIT.search(text) or re.search(r"\blumi\b", text, re.I):
            continue
        due_m = re.search(rf"\b(?:by|on|before|until)?\s*({_DAYS})\b", text, re.I)
        due = due_m.group(1).capitalize() if due_m else ""
        owner = ""
        if re.search(r"\b(i'll|i will)\b", text, re.I):
            owner = speaker
        else:
            m = re.match(r"^([A-Z][a-z]+)(?:,| will| can| could)", text)
            if m and m.group(1).lower() not in {"we", "let", "please", "can", "could", "i"}:
                owner = m.group(1)
        task = re.sub(r"^(?:[A-Z][a-z]+,\s*)?(?:ok(?:ay)?,?\s*|so,?\s*)?(?:i'll|i will|we'll|we will|let's|please|"
                      r"we need to|i need to|you need to|can you|could you|will you|[A-Z][a-z]+ will)\s+", "", text,
                      flags=re.I)
        if due_m:
            task = task.replace(due_m.group(0), "")
        task = task.strip(" .,!?")
        if len(task.split()) < 2:
            continue
        items.append({"text": task[:1].upper() + task[1:], "owner": owner, "due": due})
    return items[:10]


def _request(user: str) -> tuple[str, str]:
    m = re.search(r"^Request from ([^:\n]*):\s*(.*)$", user, re.M)
    return (m.group(1), m.group(2).strip()) if m else ("", "")


def _title(request: str, fallback: str) -> str:
    m = re.search(r"\b(plan|agenda|brief|outline|proposal|doc(?:ument)?|notes|summary|ideas|options|brainstorm)\b"
                  r"((?:\s+(?:for|of|on|about)\s+[\w' -]+?)?)(?=$|[.?!,]| on a | on sticky| on the )", request, re.I)
    if not m:
        return fallback
    t = (m.group(1) + m.group(2)).strip()
    return t[:1].upper() + t[1:60]


def _fake_doc(user: str) -> dict[str, str]:
    _asker, request = _request(user)
    title = _title(request, "Meeting doc")
    current = _section(user, "Current content").strip()
    said = [f"- {sp}: {tx}" for sp, tx in _lines(_section(user, "Recent transcript"))][-8:]
    if current:
        return {"title": title, "markdown": f"{current}\n\n## Update\n- {request}"}
    body = "\n".join(said) or "- Nothing has been discussed yet."
    return {"title": title, "markdown": f"# {title}\n\n## From the conversation\n{body}\n\n## Open questions\n- TBD"}


def _fake_board(user: str) -> dict[str, Any]:
    _asker, request = _request(user)
    groups: dict[str, list[str]] = {"Ideas": [], "Decisions": [], "Open questions": []}
    current = _section(user, "Current notes (JSON)").strip()
    if current:
        try:
            for n in json.loads(current).get("notes", []):
                groups.setdefault(n.get("group") or "Ideas", []).append(n.get("text", ""))
        except (ValueError, AttributeError):
            pass
    for _sp, text in _lines(_section(user, "Recent transcript")):
        if re.search(r"\blumi\b", text, re.I):
            continue
        note = " ".join(text.split()[:12]).rstrip(".")
        group = "Open questions" if text.endswith("?") else (
            "Decisions" if re.search(r"\b(decided|agreed|let's|we'll go)\b", text, re.I) else "Ideas")
        if note not in groups[group]:
            groups[group].append(note)
    if current:
        groups["Ideas"].append(request[:80])
    return {"title": _title(request, "Whiteboard"),
            "groups": [{"name": k, "notes": v[:10]} for k, v in groups.items() if v] or [{"name": "Ideas", "notes": []}]}


def _fake_memory_answer(user: str) -> str:
    question = _field(user, "Question").lower()
    q_words = {w for w in _WORD.findall(question) if w not in _STOPWORDS}
    best, best_n, score = "", "", 0
    for n, text in re.findall(r"^\[(\d+)\] (?:\(.*?, (?:\d{4}-\d{2}-\d{2}|unknown date)\) )?(.+)$", user, re.M):
        words = {w for w in _WORD.findall(text.lower()) if w not in _STOPWORDS}
        overlap = len(q_words & {w[:6] for w in words} | q_words & words)
        if overlap > score:
            best, best_n, score = text, n, overlap
    if not best:
        return "I couldn't find that in your meetings."
    first = re.split(r"(?<=[.!?])\s+", best.strip())[0].rstrip(".")
    return f"{first[:200]} [{best_n}]."

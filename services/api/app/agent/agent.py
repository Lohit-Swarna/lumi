"""The meeting agent: decides what to do with a request, searches, reads, answers with sources."""
from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Awaitable, Callable

from ..llm.base import LLM, LLMError, parse_json
from ..search.reader import PageReader
from ..search.searxng import SearchError, SearchResult, SearxngClient
from ..speech.tts import speakable
from . import prompts as P
from .memory import MeetingMemory

log = logging.getLogger(__name__)

_SEARCH_HINT = re.compile(
    r"\b(latest|today|tonight|yesterday|tomorrow|this (week|month|year)|current(ly)?|news|price|cost|stock|weather|"
    r"score|release|version|who (is|was)|what is|define|look (it )?up|search|google|find|statistics?|population|ceo|"
    r"founded|when (did|was|is)|where is|how (much|many))\b", re.I)


@dataclass
class Route:
    action: str
    query: str = ""
    target_language: str = ""


@dataclass
class Answer:
    text: str
    spoken: str
    sources: list[dict[str, Any]] = field(default_factory=list)
    used_search: bool = False
    action: str = "answer"
    latency_ms: int = 0
    error: str | None = None

    def chat_text(self, include_sources: bool = True) -> str:
        if not include_sources or not self.sources:
            return self.text
        refs = "\n".join(f"[{s['index']}] {s['title'][:80]} - {s['url']}" for s in self.sources)
        return f"{self.text}\n\nSources:\n{refs}"


class MeetingAgent:
    def __init__(self, llm: LLM, search: SearxngClient | None, reader: PageReader | None, *, name: str = "Nova",
                 memory: MeetingMemory | None = None, search_results: int = 6, pages_to_read: int = 3,
                 max_spoken_chars: int = 450, context_chars: int = 12000):
        self.llm = llm
        self.search = search
        self.reader = reader
        self.name = name
        self.memory = memory or MeetingMemory(context_chars)
        self.search_results = search_results
        self.pages_to_read = pages_to_read
        self.max_spoken_chars = max_spoken_chars
        self.context_chars = context_chars

    # ---------------------------------------------------------------- routing
    async def route(self, question: str) -> Route:
        q = question.strip()
        low = q.lower()
        if re.search(r"\b(summari[sz]e|recap|sum up|summary)\b", low) and re.search(r"\b(meeting|call|discussion|so far|we|this)\b", low):
            return Route("summarize")
        m = re.search(r"\btranslate\b.*?\b(?:to|into)\s+([A-Za-z]+)", q, re.I)
        if m:
            return Route("translate", target_language=_lang_code(m.group(1)))
        try:
            raw = await self.llm.chat([
                {"role": "system", "content": P.ROUTE_SYSTEM.format(name=self.name, today=date.today().isoformat())},
                {"role": "user", "content": P.ROUTE_USER.format(context=self.memory.recent(2000) or "(empty)", question=q)},
            ], json_mode=True, temperature=0.0, max_tokens=120)
            data = parse_json(raw)
            action = str(data.get("action", "answer")).lower()
            if action not in {"search", "answer", "summarize", "translate"}:
                action = "answer"
            route = Route(action, str(data.get("query") or q), _lang_code(str(data.get("target_language") or "")))
        except (LLMError, AttributeError, ValueError) as e:
            log.info("router fell back to heuristics: %s", e)
            route = Route("search" if _SEARCH_HINT.search(q) else "answer", q)
        if route.action == "search" and not self.search:
            route.action = "answer"
        return route

    # ---------------------------------------------------------------- research
    async def research(self, query: str, language: str = "auto") -> list[SearchResult]:
        assert self.search is not None
        resp = await self.search.search(query, limit=self.search_results, language=language)
        results = resp.results
        if self.reader and results:
            pages = await self.reader.read_many([r.url for r in results[: self.pages_to_read]])
            for r in results:
                page = pages.get(r.url)
                if page:
                    r.content = page.text
                    if page.title and len(r.title) < 8:
                        r.title = page.title
        extra = [*resp.answers, resp.infobox]
        if any(extra) and results:
            results[0].snippet = (" ".join(e for e in extra if e) + " " + results[0].snippet).strip()
        return results

    @staticmethod
    def _sources_block(results: list[SearchResult], per_source: int = 1800) -> str:
        lines = ["Web sources:"]
        for i, r in enumerate(results, 1):
            body = (r.content or r.snippet or "")[:per_source].replace("\n", " ")
            lines.append(f"[{i}] {r.title}\n{r.url}\n{body}")
        return "\n".join(lines) + "\n\n"

    # ---------------------------------------------------------------- main entry
    async def answer(self, question: str, *, asker: str = "a participant", language: str = "",
                     force_search: bool = False, progress: Callable[[str], Awaitable[None]] | None = None) -> Answer:
        t0 = time.perf_counter()
        question = question.strip()
        if not question:
            return Answer("Yes? What can I help with?", "Yes? What can I help with?")
        route = Route("search", question) if force_search else await self.route(question)
        try:
            if route.action == "summarize":
                text = await self.recap()
                ans = Answer(text, speakable(text, self.max_spoken_chars), action="summarize")
            elif route.action == "translate":
                source_text = _quoted(question) or (self.memory.lines[-2].text if len(self.memory.lines) >= 2 else question)
                text = await self.translate(source_text, route.target_language or "en")
                ans = Answer(text, speakable(text, self.max_spoken_chars), action="translate")
            else:
                ans = await self._answer(question, route, asker, language, progress)
        except LLMError as e:
            log.warning("LLM failure: %s", e)
            msg = "Sorry, my language model isn't reachable right now."
            ans = Answer(msg, msg, error=str(e))
        ans.latency_ms = int((time.perf_counter() - t0) * 1000)
        self.memory.add_qa(question, ans.text)
        return ans

    async def _answer(self, question: str, route: Route, asker: str, language: str,
                      progress: Callable[[str], Awaitable[None]] | None = None) -> Answer:
        results: list[SearchResult] = []
        error = None
        if route.action == "search":
            if progress:
                await progress(f"Searching the web for: {route.query or question}")
            try:
                results = await self.research(route.query or question, language or "auto")
            except SearchError as e:
                error = str(e)
                log.warning("search failed: %s", e)
        sources_block = self._sources_block(results) if results else (
            "(Web search was unavailable; answer from general knowledge and say it may be out of date.)\n\n" if error else "")
        messages = [
            {"role": "system", "content": P.ANSWER_SYSTEM.format(name=self.name, language=P.language_name(language),
                                                                   today=date.today().isoformat())},
            {"role": "user", "content": P.ANSWER_USER.format(context=self.memory.context(self.context_chars // 2),
                                                               sources_block=sources_block, asker=asker, question=question)},
        ]
        text = (await self.llm.chat(messages, max_tokens=400)).strip() or "Sorry, I couldn't come up with an answer."
        sources = _cited_sources(text, results)
        return Answer(text=text, spoken=speakable(text, self.max_spoken_chars), sources=sources,
                      used_search=bool(results), action=route.action, error=error)

    # ---------------------------------------------------------------- utilities
    async def translate(self, text: str, target: str) -> str:
        target = _lang_code(target) or target
        out = await self.llm.chat([
            {"role": "system", "content": P.TRANSLATE_SYSTEM.format(target_name=P.language_name(target), target=target)},
            {"role": "user", "content": P.TRANSLATE_USER.format(text=text)},
        ], temperature=0.1, max_tokens=max(64, len(text)))
        return out.strip().strip('"')

    async def recap(self) -> str:
        if not self.memory.lines:
            return "Nothing has been discussed yet."
        notes = await self.update_notes(force=True)
        return notes

    async def update_notes(self, force: bool = False) -> str:
        """Fold the transcript into the rolling notes kept in memory."""
        if not force and self.memory.lines_since_notes == 0:
            return self.memory.notes
        transcript = self.memory.recent(self.context_chars // 2)
        out = await self.llm.chat([
            {"role": "system", "content": P.ROLLING_SUMMARY_SYSTEM},
            {"role": "user", "content": P.ROLLING_SUMMARY_USER.format(previous=self.memory.notes or "(none)", transcript=transcript)},
        ], temperature=0.2, max_tokens=350)
        self.memory.notes = out.strip()
        self.memory.lines_since_notes = 0
        return self.memory.notes

    async def summarize_meeting(self, transcript: str, language: str = "") -> dict[str, Any]:
        """Final minutes. Long transcripts are condensed chunk by chunk first (map-reduce)."""
        if not transcript.strip():
            return {"title": "Empty meeting", "overview": "No speech was captured.", "key_points": [], "decisions": [],
                    "action_items": [], "open_questions": []}
        budget = self.context_chars
        if len(transcript) > budget:
            chunks = [transcript[i:i + budget] for i in range(0, len(transcript), budget)]
            notes = []
            for c in chunks:
                notes.append(await self.llm.chat([
                    {"role": "system", "content": P.CHUNK_NOTES_SYSTEM},
                    {"role": "user", "content": c},
                ], temperature=0.2, max_tokens=300))
            transcript = "\n\n".join(f"Part {i + 1} notes:\n{n}" for i, n in enumerate(notes))
        raw = await self.llm.chat([
            {"role": "system", "content": P.SUMMARY_SYSTEM.format(language=P.language_name(language) if language else "English")},
            {"role": "user", "content": P.SUMMARY_USER.format(transcript=transcript)},
        ], json_mode=True, temperature=0.2, max_tokens=900)
        try:
            data = parse_json(raw)
            if not isinstance(data, dict):
                raise LLMError("summary is not an object")
        except LLMError:
            data = {"title": "Meeting summary", "overview": raw.strip()}
        return _normalize_summary(data)


def _normalize_summary(data: dict[str, Any]) -> dict[str, Any]:
    def str_list(v: Any) -> list[str]:
        if isinstance(v, str):
            return [v] if v.strip() else []
        return [str(x) for x in (v or []) if str(x).strip()]
    items = []
    for it in data.get("action_items") or []:
        if isinstance(it, dict):
            items.append({"owner": str(it.get("owner", "") or ""), "task": str(it.get("task", "") or ""),
                          "due": str(it.get("due", "") or "")})
        elif str(it).strip():
            items.append({"owner": "", "task": str(it), "due": ""})
    return {
        "title": str(data.get("title") or "Meeting summary"),
        "overview": str(data.get("overview") or ""),
        "key_points": str_list(data.get("key_points")),
        "decisions": str_list(data.get("decisions")),
        "action_items": items,
        "open_questions": str_list(data.get("open_questions")),
    }


def _cited_sources(text: str, results: list[SearchResult]) -> list[dict[str, Any]]:
    if not results:
        return []
    cited = sorted({int(n) for n in re.findall(r"\[(\d+)\]", text) if 1 <= int(n) <= len(results)})
    indices = cited or list(range(1, min(3, len(results)) + 1))
    return [results[i - 1].to_source(i) for i in indices]


def _quoted(text: str) -> str:
    m = re.search(r"[\"“'‘](.+?)[\"”'’]", text)
    if m and len(m.group(1)) > 3:
        return m.group(1)
    m = re.search(r"translate\s+(.+?)\s+(?:to|into)\s+\w+", text, re.I)
    if m and m.group(1).lower() not in {"that", "this", "it", "what he said", "what she said", "what they said", "the last sentence"}:
        return m.group(1)
    return ""


_NAME_TO_CODE = {v.lower(): k for k, v in P.LANGUAGE_NAMES.items()}


def _lang_code(value: str) -> str:
    v = (value or "").strip().lower()
    if not v:
        return ""
    if v in P.LANGUAGE_NAMES:
        return v
    return _NAME_TO_CODE.get(v, v[:2] if len(v) > 3 else v)

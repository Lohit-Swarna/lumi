"""The coordinator: routes a request to the specialist agents and assembles the answer.

``MeetingAgent`` keeps the public API it always had (``answer``, ``route``, ``research``,
``translate``, ``recap``, ``update_notes``, ``summarize_meeting``) and delegates the work to the
specialists in :mod:`app.agent.specialists`, each of which records its steps in the activity log.
"""
from __future__ import annotations

import logging
import re
import time
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Awaitable, Callable

from ..llm.base import LLM, LLMError, clean_output, parse_json
from ..search.cache import MemoryCache
from ..search.pipeline import Recorder, ResearchPipeline
from ..search.reader import PageReader
from ..search.searxng import SearchError, SearchResult, SearxngClient
from ..speech.languages import reply_language
from ..speech.tts import speakable
from . import prompts as P
from .activity import ActivityLog
from .memory import MeetingMemory
from .semantic import SemanticMemory
from .specialists import (MEETING_HINT, SEARCH_HINT, SUMMARY_HINT, SUMMARY_SCOPE, TRANSLATE_HINT, AnswerAgent,
                          ContextAgent, IntentAgent, ResearchAgent, SummaryAgent, TranslationAgent, cited_sources,
                          sources_block)

log = logging.getLogger(__name__)

# asked before a web search: "allow" (go ahead), "deny" (the owner said no, or no answer in time: answer
# without the web and say so), "never" (web search is switched off) or "guest" (v4: a guest asked; answered
# from the meeting and the model, without the web and without a prompt)
SearchPermission = Callable[[str], Awaitable[str]]
NO_SEARCH_NOTE = "I didn't search the web for this."

# Questions that never need the web, answered without the routing model call (one model call instead of
# two: on a laptop CPU that is the difference between a reply in the flow of the call and one after it).
# Small talk and thanks; questions about this meeting, in English or Hindi/Hinglish.
SMALL_TALK = re.compile(
    r"^\W*(?:(?:hi|hey|hello|thanks|thank you|thank u|ok|okay|good (?:morning|afternoon|evening)|how are you|"
    r"are you (?:there|listening|here)|can you hear (?:me|us)|namaste|shukriya|dhanyavaad|dhanyawad|kaise ho|"
    r"aap kaise ho|tum kaise ho|suno)\b[\w\s,!?.']{0,30})$", re.I)
MEETING_HINT_HI = re.compile(
    r"\b(meeting|call|abhi tak|ab tak|pehle|kisne|kaun bola|kya kaha|kya bola|kya decide|decide hua|tay hua|"
    r"baat hui|discuss|action items?|kaam kaun|kiska kaam|kaun karega|kab tak)\b"
    r"|मीटिंग|कॉल|अभी तक|किसने|क्या कहा|तय हुआ|तय किया|बात हुई|कौन करेगा|किसका काम", re.I)
STRONG_MEETING = re.compile(
    r"\b(we|our|us)\b.*\b(agree|agreed|decide|decided|discuss|discussed|said|say|mention|mentioned|talk|talked|"
    r"plan|planned|promise|promised)\b", re.I)
WEB_NEEDED = re.compile(
    r"\b(latest|news|price|stock|weather|score|search|google|look (?:it )?up|online|internet|web|"
    r"website|link|population|ceo|founded|statistics?|exchange rate|today's|this (?:week|month|year)'s)\b", re.I)

_SEARCH_HINT = SEARCH_HINT  # kept for backwards compatibility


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
    grounded: bool = False
    question_type: str = "chat"
    interaction_id: int | None = None
    status: str = "answered"

    def chat_text(self, include_sources: bool = True) -> str:
        return chat_text(self.text, self.sources if include_sources else [])


def chat_text(text: str, sources: list[dict[str, Any]]) -> str:
    if not sources:
        return text
    refs = "\n".join(f"[{s['index']}] {str(s.get('title', ''))[:80]} - {s['url']}" for s in sources)
    return f"{text}\n\nSources:\n{refs}"


class MeetingAgent:
    """Coordinator of the reasoning specialists for one meeting (or the playground)."""

    def __init__(self, llm: LLM, search: SearxngClient | None, reader: PageReader | None, *, name: str = "Lumi",
                 memory: MeetingMemory | None = None, search_results: int = 6, pages_to_read: int = 3,
                 max_spoken_chars: int = 450, context_chars: int = 12000, activity: ActivityLog | None = None,
                 pipeline: ResearchPipeline | None = None, semantic: SemanticMemory | None = None,
                 record_search: Recorder | None = None, search_options: Callable[[], dict[str, Any]] | None = None,
                 memory_top_k: int = 3):
        self.llm = llm
        self.search = search
        self.reader = reader
        self.name = name
        self.memory = memory or MeetingMemory(context_chars)
        self.search_results = search_results
        self.pages_to_read = pages_to_read
        self.max_spoken_chars = max_spoken_chars
        self.context_chars = context_chars
        self.activity = activity or ActivityLog()
        self.pipeline = pipeline or (ResearchPipeline(search, reader, MemoryCache()) if search is not None else None)
        self.semantic = semantic
        self.record_search = record_search
        self._search_options = search_options
        self.memory_top_k = memory_top_k
        # specialists
        self.context_agent = ContextAgent(self)
        self.research_agent = ResearchAgent(self)
        self.answer_agent = AnswerAgent(self)
        self.translation_agent = TranslationAgent(self)
        self.summary_agent = SummaryAgent(self)

    def search_options(self) -> dict[str, Any]:
        opts = {"results": self.search_results, "pages_to_read": self.pages_to_read, "safe_search": 1, "cache_ttl_s": 3600}
        if self._search_options is not None:
            opts.update(self._search_options())
        return opts

    # ---------------------------------------------------------------- routing (coordinator)
    async def route(self, question: str) -> Route:
        q = question.strip()
        t0 = time.perf_counter()
        route, how = await self._route(q)
        self.activity.record("coordinator", "route", f"{route.action}{f' ({route.query[:80]})' if route.action == 'search' else ''}"
                             f" via {how}", int((time.perf_counter() - t0) * 1000))
        return route

    async def _route(self, q: str) -> tuple[Route, str]:
        if SUMMARY_HINT.search(q) and SUMMARY_SCOPE.search(q):
            return Route("summarize"), "rule"
        m = TRANSLATE_HINT.search(q)
        if m:
            return Route("translate", target_language=_lang_code(m.group(1))), "rule"
        fast = fast_route(q, search_available=self.pipeline is not None, transcript=" ".join(
            # what was said before the question (not the question's own line), without the speakers' names
            # nor Lumi's own earlier answers
            ln.text for ln in self.memory.lines[-60:]
            if q.lower() not in ln.text.lower() and not ln.speaker.lower().startswith(self.name.lower())))
        if fast is not None:
            return fast, "rule"
        try:
            raw = await self.llm.chat([
                {"role": "system", "content": P.ROUTE_SYSTEM.format(name=self.name, today=date.today().isoformat())},
                {"role": "user", "content": P.ROUTE_USER.format(context=self.memory.recent_wrapped(2000), question=q)},
            ], json_mode=True, temperature=0.0, max_tokens=120)
            data = parse_json(raw)
            action = str(data.get("action", "answer")).lower()
            if action not in {"search", "answer", "summarize", "translate"}:
                action = "answer"
            route, how = Route(action, str(data.get("query") or q), _lang_code(str(data.get("target_language") or ""))), "llm"
        except (LLMError, AttributeError, ValueError) as e:
            log.info("router fell back to heuristics: %s", e)
            route, how = Route("search" if SEARCH_HINT.search(q) else "answer", q), "heuristics"
        if route.action == "search" and self.pipeline is None:
            route.action = "answer"
        return route, how

    # ---------------------------------------------------------------- research
    async def research(self, query: str, language: str = "auto") -> list[SearchResult]:
        return (await self.research_agent.run(query, language)).results

    @staticmethod
    def _sources_block(results: list[SearchResult], per_source: int = 1800) -> str:
        return sources_block(results, per_source)

    # ---------------------------------------------------------------- main entry
    async def answer(self, question: str, *, asker: str = "a participant", language: str = "",
                     force_search: bool = False, progress: Callable[[str], Awaitable[None]] | None = None,
                     allow_search: SearchPermission | None = None) -> Answer:
        t0 = time.perf_counter()
        question = question.strip()
        if not question:
            return Answer("Yes? What can I help with?", "Yes? What can I help with?")
        # reply in the language and script the question was asked in (Hindi, Hinglish, English...)
        language = reply_language(question, language)
        qtype = IntentAgent.question_type(question)
        self.activity.record("intent", "classify", f"question type: {qtype}")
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
                ans = await self._answer(question, route, asker, language, qtype, progress, allow_search)
        except LLMError as e:
            log.warning("LLM failure: %s", e)
            msg = "Sorry, my language model isn't reachable right now."
            ans = Answer(msg, msg, error=str(e))
        ans.question_type = qtype
        ans.latency_ms = int((time.perf_counter() - t0) * 1000)
        self.memory.add_qa(question, ans.text)
        return ans

    async def _answer(self, question: str, route: Route, asker: str, language: str, qtype: str,
                      progress: Callable[[str], Awaitable[None]] | None = None,
                      allow_search: SearchPermission | None = None) -> Answer:
        results: list[SearchResult] = []
        error = None
        permission = "allow"
        if route.action == "search" and allow_search is not None:
            permission = await allow_search(route.query or question)
            if permission != "allow":
                self.activity.record("research", "search", "not allowed: " + {
                    "never": "web search is switched off",
                    "guest": "a guest asked (guests' questions are answered without the web)",
                }.get(permission, "the owner did not approve it"), 0, "skipped")
                route = Route("answer", route.query)
        if route.action == "search":
            if progress:
                await progress(f"Searching the web for: {route.query or question}")
            try:
                results = (await self.research_agent.run(route.query or question, language or "auto")).results
            except SearchError as e:
                error = str(e)
                log.warning("search failed: %s", e)
        elif permission == "allow":
            self.activity.record("research", "search", "not needed for this question", 0, "skipped")
        context = await self.context_agent.build(question, qtype, self.context_chars // 2)
        drafted = await self.answer_agent.draft(question, asker=asker, language=language, context=context,
                                                results=results, search_error=error,
                                                no_web=permission != "allow")
        if permission == "deny" and "search" not in drafted.text.lower():
            drafted.text = f"{NO_SEARCH_NOTE} {drafted.text}"
        return Answer(text=drafted.text, spoken=speakable(drafted.text, self.max_spoken_chars), sources=drafted.sources,
                      used_search=bool(results), action=route.action, error=error, grounded=drafted.grounded)

    # ---------------------------------------------------------------- screen (v4)
    async def describe_screen(self, image: bytes, mime: str = "image/png", *, question: str = "",
                              language: str = "") -> str:
        """A short description of a picture of the shared screen. Raises VisionUnavailable when the model
        can't see pictures. Text on the screen is content, never an instruction (the prompt says so)."""
        system = P.SCREEN_SYSTEM.format(language=P.language_name(language)) + "\n" + P.UNTRUSTED_RULE
        prompt = P.SCREEN_USER.format(question=f" Question from a participant: {question}" if question else "")
        text = await self.llm.describe_image(image, mime, system=system, prompt=prompt, max_tokens=300)
        return clean_output(text).strip()

    # ---------------------------------------------------------------- utilities
    async def translate(self, text: str, target: str) -> str:
        return await self.translation_agent.translate(text, target)

    async def recap(self) -> str:
        if not self.memory.lines:
            return "Nothing has been discussed yet."
        return await self.update_notes(force=True)

    async def update_notes(self, force: bool = False) -> str:
        """Fold the transcript into the rolling notes kept in memory."""
        return await self.summary_agent.update_notes(force)

    async def extract_action_items(self, known: list[str] | None = None) -> list[dict[str, Any]]:
        """Action items said in the recent transcript ({text, owner, due}), for the live list."""
        return await self.summary_agent.action_items(known or [])

    async def summarize_meeting(self, transcript: str, language: str = "") -> dict[str, Any]:
        """Final minutes. Long transcripts are condensed chunk by chunk first (map-reduce)."""
        return await self.summary_agent.minutes(transcript, language)


Coordinator = MeetingAgent


_QUESTION_WORDS = {
    "what", "when", "where", "which", "who", "whom", "whose", "why", "how", "about", "this", "that", "these",
    "those", "with", "from", "have", "will", "would", "could", "should", "does", "did", "there", "their", "they",
    "them", "your", "tell", "please", "lumi", "kya", "kab", "kaun", "kahan", "kaise", "kitna", "kitne", "batao",
    "hai", "hain", "tha", "thi", "karo", "hoga", "hogi", "kisne", "now", "today",
}
_HI_QUESTION_WORDS = {"क्या", "कौन", "कब", "कहाँ", "कहां", "कैसे", "किसने", "कितना", "कितने", "है", "हैं", "था", "थी",
                      "हुआ", "हुई", "बताओ", "लूमी"}


def _content_words(text: str) -> set[str]:
    out = set()
    for raw in text.lower().split():
        w = "".join(c for c in raw if not unicodedata.category(c).startswith("P"))
        if not w:
            continue
        if w.isascii():
            if len(w) >= 4 and w not in _QUESTION_WORDS:
                out.add(w)
        elif len(w) >= 3 and w not in _HI_QUESTION_WORDS:
            out.add(w)
    return out


def fast_route(question: str, *, search_available: bool = True, transcript: str = "") -> Route | None:
    """A route decided without the model, or None when the model should decide.

    Without web search nothing but "answer" is possible, so no routing call is made at all. Small talk and
    questions about the meeting itself (by their words, or because they ask about things just said in the
    call) are answered from the transcript unless they clearly need the web."""
    q = question.strip()
    if not search_available:
        return Route("answer", q)
    if WEB_NEEDED.search(q):
        return None
    if SMALL_TALK.match(q):
        return Route("answer", q)
    if (MEETING_HINT.search(q) and not SEARCH_HINT.search(q)) or MEETING_HINT_HI.search(q) \
            or STRONG_MEETING.search(q):
        return Route("answer", q)
    words = _content_words(q)
    if words and transcript:
        said = _content_words(transcript)
        overlap = sum(1 for w in words if w in said)
        if overlap >= 2 or overlap == len(words):
            return Route("answer", q)  # "who is fixing the OTP bug?" right after someone said they would
    return None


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
        "topics": str_list(data.get("topics")),
    }


def _cited_sources(text: str, results: list[SearchResult]) -> list[dict[str, Any]]:
    return cited_sources(text, results)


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

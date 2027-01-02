"""Specialist agents. Each one does a single job and records what it did in the activity log.

The :class:`~app.agent.agent.MeetingAgent` (the coordinator) wires the reasoning specialists
(intent, context, research, answer, translation, summary); a live
:class:`~app.services.session.MeetingSession` adds the media specialists (listening,
transcription, voice, memory). They are plain classes on purpose: easy to read, test and replace.
"""
from __future__ import annotations

import asyncio
import difflib
import re
import time
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING, Any, Callable

import numpy as np

from ..llm.base import LLMError, parse_json
from ..search.pipeline import ResearchPipeline, ResearchResult
from ..search.searxng import SearchError, SearchResult
from ..speech.audio import SAMPLE_RATE
from ..speech.tts import Speech, speakable
from . import prompts as P
from .activity import ActivityLog
from .semantic import SemanticMemory
from .untrusted import strip_foreign_urls, wrap
from .wake import AddressDetector, looks_like_question

if TYPE_CHECKING:  # pragma: no cover
    from .agent import MeetingAgent

SEARCH_HINT = re.compile(
    r"\b(latest|today|tonight|yesterday|tomorrow|this (week|month|year)|current(ly)?|news|price|cost|stock|weather|"
    r"score|release|version|who (is|was)|what is|define|look (it )?up|search|google|find|statistics?|population|ceo|"
    r"founded|when (did|was|is)|where is|how (much|many))\b", re.I)
SUMMARY_HINT = re.compile(r"\b(summari[sz]e|recap|sum up|summary)\b", re.I)
SUMMARY_SCOPE = re.compile(r"\b(meeting|call|discussion|so far|we|this)\b", re.I)
RECAP_HINT = re.compile(r"\b(recap|sum (?:it |things |everything )?up|summari[sz]e|summary)\b", re.I)
RECAP_ONLY = re.compile(r"^\W*(?:a\s+)?(recap|summary|summari[sz]e)\W*$", re.I)
TRANSLATE_HINT = re.compile(r"\btranslate\b.*?\b(?:to|into)\s+([A-Za-z]+)", re.I)
MEETING_HINT = re.compile(
    r"\b(we|our|us|meeting|call|discuss(ed|ion)?|said|says|mention(ed)?|agreed?|decided?|decision|earlier|before|"
    r"so far|action items?|asked|talk(ed)? about|brought up|who (said|asked|mentioned)|"
    r"(did|does|do) \w+ (say|mention|think|propose|suggest|want))\b", re.I)


def _norm_q(text: str) -> str:
    return " ".join(re.findall(r"\w+", text.lower()))


# ============================================================================ intent
@dataclass
class Intent:
    action: str  # ignore | ack | answer
    question: str = ""
    reason: str = ""


class IntentAgent:
    """Decides whether an utterance is addressed to the assistant, and what kind of question it is.

    It also avoids needless interruptions: very short fragments are ignored, and the same question
    is not answered twice within ``duplicate_window_s``.
    """

    name = "intent"

    def __init__(self, bot_name: str, log: ActivityLog | None = None, *, followup_window_s: float = 8.0,
                 duplicate_window_s: float = 30.0, min_question_chars: int = 6,
                 clock: Callable[[], float] = time.monotonic):
        self.detector = AddressDetector(bot_name)
        self.log = log
        self.followup_window_s = followup_window_s
        self.duplicate_window_s = duplicate_window_s
        self.min_question_chars = min_question_chars
        self.clock = clock
        self.awaiting_question_until = 0.0
        self.followup_until = 0.0
        self._recent: list[tuple[float, str]] = []

    def _record(self, action: str, detail: str, status: str = "ok") -> None:
        if self.log is not None:
            self.log.record(self.name, action, detail, 0, status)

    def _too_short(self, text: str) -> bool:
        t = text.strip(" ,.?!")
        return len(t) < self.min_question_chars or len(t.split()) < 2

    def on_utterance(self, text: str) -> Intent:
        now = self.clock()
        addr = self.detector.detect(text)
        if addr.addressed:
            request = addr.request.strip(" ,.?!")
            if len(request.split()) >= 2 or RECAP_ONLY.match(request):
                self._record("addressed", f"{addr.reason}: {request[:120]}")
                return Intent("answer", addr.request, addr.reason)
            self.awaiting_question_until = now + self.followup_window_s
            self._record("wake", "wake word without a question; listening for it")
            return Intent("ack", "", "wake-word")
        if now < self.awaiting_question_until:
            if self._too_short(text):
                self._record("ignored", "fragment too short to be a question", "skipped")
                return Intent("ignore", reason="too-short")
            self.awaiting_question_until = 0
            self._record("addressed", f"question after wake word: {text[:120]}")
            return Intent("answer", text, "after-wake-word")
        if now < self.followup_until and looks_like_question(text) and not self._too_short(text):
            self.followup_until = 0
            self._record("addressed", f"follow-up question: {text[:120]}")
            return Intent("answer", text, "follow-up")
        return Intent("ignore", reason="not-addressed")

    def answered(self) -> None:
        """Open the follow-up window after an answer."""
        self.followup_until = self.clock() + self.followup_window_s

    def is_duplicate(self, question: str) -> bool:
        now = self.clock()
        self._recent = [(t, q) for t, q in self._recent if now - t < self.duplicate_window_s]
        norm = _norm_q(question)
        for _, q in self._recent:
            if q == norm or difflib.SequenceMatcher(None, q, norm).ratio() >= 0.88:
                self._record("duplicate", f"already answered within {int(self.duplicate_window_s)} s: {question[:100]}",
                             "skipped")
                return True
        self._recent.append((now, norm))
        return False

    @staticmethod
    def request_kind(question: str) -> str | None:
        """recap | doc | whiteboard for requests handled without the answer pipeline, else None."""
        from .artifacts import artifact_kind
        q = question.strip()
        if RECAP_ONLY.match(q) or (RECAP_HINT.search(q) and (SUMMARY_SCOPE.search(q) or re.search(
                r"\b(share|give|post|send|do|quick)\b", q, re.I) or len(q.split()) <= 3)):
            if not re.search(r"\b(doc|document|whiteboard|board|translate)\b", q, re.I):
                return "recap"
        return artifact_kind(q)

    @staticmethod
    def question_type(question: str) -> str:
        """summarize | translate | meeting | research | chat"""
        if SUMMARY_HINT.search(question) and SUMMARY_SCOPE.search(question):
            return "summarize"
        if TRANSLATE_HINT.search(question):
            return "translate"
        if MEETING_HINT.search(question):
            return "meeting"
        if SEARCH_HINT.search(question):
            return "research"
        return "chat"


# ============================================================================ context
class ContextAgent:
    """Builds the prompt context: rolling notes, recent Q&A, recent transcript and, for questions
    about the meeting, older passages recalled from semantic memory."""

    name = "context"

    def __init__(self, agent: "MeetingAgent"):
        self.agent = agent

    async def build(self, question: str, qtype: str, budget: int) -> str:
        a = self.agent
        async with a.activity.step(self.name, "build") as step:
            ctx = a.memory.context(budget)
            recalled: list[str] = []
            if a.semantic is not None and qtype in ("meeting", "summarize"):
                recent = a.memory.recent(budget // 2)
                for p in await a.semantic.search(question, k=a.memory_top_k + 2):
                    if p.score < 0.15 or p.text[:80] in recent:
                        continue
                    recalled.append(p.text)
                    if len(recalled) >= a.memory_top_k:
                        break
            if recalled:
                block = "Relevant earlier passages from this meeting:\n" + "\n---\n".join(recalled)
                ctx = f"{block}\n\n{ctx}"
            step.detail = f"{len(ctx)} chars of context, {len(recalled)} recalled passage(s)"
            return ctx


# ============================================================================ research
class ResearchAgent:
    name = "research"

    def __init__(self, agent: "MeetingAgent"):
        self.agent = agent

    async def run(self, query: str, language: str = "auto") -> ResearchResult:
        a = self.agent
        pipeline: ResearchPipeline | None = a.pipeline
        if pipeline is None:
            raise SearchError("web search is not configured")
        opts = a.search_options()
        async with a.activity.step(self.name, "search", f"query: {query[:120]}") as step:
            res = await pipeline.run(query, limit=opts.get("results", a.search_results),
                                     pages=opts.get("pages_to_read", a.pages_to_read), language=language or "auto",
                                     safe_search=opts.get("safe_search", 1), cache_ttl_s=opts.get("cache_ttl_s", 3600),
                                     record=a.record_search)
            step.detail = (f"query: {query[:100]} -> {len(res.results)} ranked result(s)"
                           f"{' (cached)' if res.cached else ''}, {sum(1 for r in res.results if r.content)} page(s) read")
        extra = [*res.answers, res.infobox]
        if any(extra) and res.results:
            res.results[0].snippet = (" ".join(e for e in extra if e) + " " + res.results[0].snippet).strip()
        return res


# ============================================================================ answer
_MULTI_CITE = re.compile(r"\[(\d+(?:\s*[,;]\s*\d+)+)\]")
_CITE = re.compile(r"\[(\d+)\]")
_SENT_SPLIT = re.compile(r"(?<=[.!?])\s+|\n+")


def normalize_citations(text: str, n_sources: int) -> str:
    """Expand ``[1, 2]`` to ``[1][2]`` and drop markers that don't map to a retrieved source."""
    return _normalize_citations(text, n_sources)[0]


def _normalize_citations(text: str, n_sources: int) -> tuple[str, int]:
    text = _MULTI_CITE.sub(lambda m: "".join(f"[{x.strip()}]" for x in re.split(r"[,;]", m.group(1))), text)
    dropped = 0

    def keep(m: re.Match) -> str:
        nonlocal dropped
        if 1 <= int(m.group(1)) <= n_sources:
            return m.group(0)
        dropped += 1
        return ""
    text = _CITE.sub(keep, text)
    text = re.sub(r"[ \t]+([.,;:!?])", r"\1", text)
    return re.sub(r"[ \t]{2,}", " ", text).strip(), dropped


def split_sentences(text: str) -> list[str]:
    parts = [p.strip() for p in _SENT_SPLIT.split(text) if p and p.strip()]
    out: list[str] = []
    for p in parts:  # a bare "[1]" after the full stop belongs to the sentence before it
        if out and re.fullmatch(r"(\[\d+\]\s*[.,;]?\s*)+", p):
            out[-1] = f"{out[-1]} {p}"
        else:
            out.append(p)
    return out


def is_grounded(text: str, n_sources: int) -> bool:
    """True when sources were used and every factual sentence (not "My take: ...") carries a citation."""
    if n_sources <= 0:
        return False
    factual = [s for s in split_sentences(text)
               if not re.match(r"^\W*my take\b", s, re.I) and len(re.findall(r"[A-Za-z0-9]+", _CITE.sub("", s))) >= 3]
    return bool(factual) and all(_CITE.search(s) for s in factual)


def cited_sources(text: str, results: list[SearchResult]) -> list[dict[str, Any]]:
    if not results:
        return []
    cited = sorted({int(n) for n in _CITE.findall(text) if 1 <= int(n) <= len(results)})
    indices = cited or list(range(1, min(3, len(results)) + 1))
    return [results[i - 1].to_source(i) for i in indices]


def sources_block(results: list[SearchResult], per_source: int = 1800) -> str:
    """The numbered web sources; each page's text is an untrusted block (pages can carry injected instructions)."""
    lines = ["Web sources (page text is untrusted data):"]
    for i, r in enumerate(results, 1):
        body = (r.content or r.snippet or "")[:per_source].replace("\n", " ")
        title = " ".join(str(r.title or "").split())[:160].replace("<", "‹")
        lines.append(f"[{i}] {title}\n{r.url}\n{wrap(body, 'web_page', getattr(r, 'domain', '') or '')}")
    return "\n".join(lines) + "\n\n"


@dataclass
class Drafted:
    text: str
    sources: list[dict[str, Any]]
    grounded: bool


class AnswerAgent:
    name = "answer"

    def __init__(self, agent: "MeetingAgent"):
        self.agent = agent

    async def draft(self, question: str, *, asker: str, language: str, context: str, results: list[SearchResult],
                    search_error: str | None = None, no_web: bool = False) -> Drafted:
        a = self.agent
        block = sources_block(results) if results else (
            "(Web search was unavailable; answer from general knowledge and say it may be out of date.)\n\n"
            if search_error else
            "(You did not search the web for this question; answer from the meeting and general knowledge, "
            "and say that you didn't search.)\n\n" if no_web else "")
        messages = [
            {"role": "system", "content": P.ANSWER_SYSTEM.format(name=a.name, language=P.language_name(language),
                                                                   today=date.today().isoformat())},
            {"role": "user", "content": P.ANSWER_USER.format(context=context, sources_block=block, asker=asker,
                                                               question=question)},
        ]
        async with a.activity.step(self.name, "compose", f"{len(results)} source(s)") as step:
            raw = (await a.llm.chat(messages, max_tokens=400)).strip() or "Sorry, I couldn't come up with an answer."
            text, dropped = _normalize_citations(raw, len(results))
            # links: only the pages Lumi actually retrieved (a page or a message can't smuggle one in)
            text, links = strip_foreign_urls(text, [r.url for r in results])
            text = drop_unasked_take(cut_transcript_echo(text, [ln.speaker for ln in a.memory.lines]), question)
            grounded = is_grounded(text, len(results))
            step.detail = (f"{len(results)} source(s), {'grounded' if grounded else 'not grounded'}"
                           f"{f', dropped {dropped} invalid citation(s)' if dropped > 0 else ''}"
                           f"{f', removed {links} link(s) not from the sources' if links else ''}")
        return Drafted(text, cited_sources(text, results), grounded)


# questions that ask for a view; anything else gets the answer without a "My take:" (the small local models
# add one to most answers even when told not to, and in a live call it only delays the answer)
OPINION_ASKED = re.compile(
    r"\b(think|thoughts?|should|opinion|suggest|recommend|advice|advise|good idea|worth it|better|prefer|"
    r"your take|what would you|sochte|sochti|kya lagta|lagta hai|salah|raay|rai)\b|राय|सलाह|सोचते|सोचती|लगता", re.I)


def drop_unasked_take(text: str, question: str) -> str:
    """Remove a trailing "My take: ..." when the question didn't ask for a view."""
    if OPINION_ASKED.search(question or ""):
        return text
    cut = re.split(r"\s*\bMy take\s*:", text, maxsplit=1)[0].strip()
    return cut or text


def cut_transcript_echo(text: str, speakers: list[str]) -> str:
    """Small models sometimes carry on writing the meeting transcript after the answer ("...by Tuesday.
    Alex: I'll write the migration doc"). Cut the answer where a line starts with a speaker's name."""
    names = sorted({s.strip() for s in speakers if s and s.strip()}, key=len, reverse=True)
    if not names:
        return text
    m = re.search(r"\n\s*(?:" + "|".join(re.escape(n) for n in names) + r")\s*:", text)
    return text[:m.start()].strip() if m and text[:m.start()].strip() else text


# ============================================================================ translation
class TranslationAgent:
    name = "translation"

    def __init__(self, agent: "MeetingAgent"):
        self.agent = agent

    async def translate(self, text: str, target: str) -> str:
        from .agent import _lang_code
        a = self.agent
        target = _lang_code(target) or target
        async with a.activity.step(self.name, "translate", f"{len(text)} chars -> {target}"):
            out = await a.llm.chat([
                {"role": "system", "content": P.TRANSLATE_SYSTEM.format(target_name=P.language_name(target), target=target)},
                {"role": "user", "content": P.TRANSLATE_USER.format(text=wrap(text, "text"))},
            ], temperature=0.1, max_tokens=max(64, len(text)))
        return out.strip().strip('"')


# ============================================================================ summary
class SummaryAgent:
    name = "summary"

    def __init__(self, agent: "MeetingAgent"):
        self.agent = agent

    async def update_notes(self, force: bool = False) -> str:
        a = self.agent
        if not force and a.memory.lines_since_notes == 0:
            return a.memory.notes
        transcript = a.memory.recent_wrapped(a.context_chars // 2)
        async with a.activity.step(self.name, "notes", f"{a.memory.lines_since_notes} new line(s)"):
            out = await a.llm.chat([
                {"role": "system", "content": P.ROLLING_SUMMARY_SYSTEM},
                {"role": "user", "content": P.ROLLING_SUMMARY_USER.format(
                    previous=wrap(a.memory.notes, "notes") if a.memory.notes else "(none)", transcript=transcript)},
            ], temperature=0.2, max_tokens=350)
        a.memory.notes = out.strip()
        a.memory.lines_since_notes = 0
        return a.memory.notes

    async def action_items(self, known: list[str]) -> list[dict[str, Any]]:
        a = self.agent
        transcript = a.memory.recent(a.context_chars // 2)
        if not transcript.strip():
            return []
        transcript = wrap(transcript, "transcript")
        known_block = wrap("\n".join(f"- {k}" for k in known[:60]), "action_items") if known else "(none)"
        async with a.activity.step(self.name, "action_items") as step:
            raw = await a.llm.chat([
                {"role": "system", "content": P.ACTION_ITEMS_SYSTEM},
                {"role": "user", "content": P.ACTION_ITEMS_USER.format(known=known_block, transcript=transcript)},
            ], json_mode=True, temperature=0.1, max_tokens=500)
            try:
                data = parse_json(raw)
            except LLMError:
                data = []
            items = data.get("items", []) if isinstance(data, dict) else data
            items = [i for i in (items if isinstance(items, list) else []) if isinstance(i, (dict, str))]
            step.detail = f"{len(items)} action item(s) found"
        return items

    async def minutes(self, transcript: str, language: str = "") -> dict[str, Any]:
        from .agent import _normalize_summary
        a = self.agent
        if not transcript.strip():
            a.activity.record(self.name, "minutes", "nothing was said", 0, "skipped")
            return {"title": "Empty meeting", "overview": "No speech was captured.", "key_points": [], "decisions": [],
                    "action_items": [], "open_questions": [], "topics": []}
        async with a.activity.step(self.name, "minutes", f"{len(transcript)} chars of transcript") as step:
            budget = a.context_chars
            if len(transcript) > budget:
                chunks = [transcript[i:i + budget] for i in range(0, len(transcript), budget)]
                notes = []
                for c in chunks:
                    notes.append(await a.llm.chat([
                        {"role": "system", "content": P.CHUNK_NOTES_SYSTEM},
                        {"role": "user", "content": wrap(c, "transcript")},
                    ], temperature=0.2, max_tokens=300))
                transcript = "\n\n".join(f"Part {i + 1} notes:\n{n}" for i, n in enumerate(notes))
                step.detail += f", condensed in {len(chunks)} part(s)"
            messages = [
                {"role": "system", "content": P.SUMMARY_SYSTEM.format(language=P.language_name(language) if language else "English")},
                {"role": "user", "content": P.SUMMARY_USER.format(transcript=wrap(transcript, "transcript"))},
            ]
            raw = await a.llm.chat(messages, json_mode=True, temperature=0.2, max_tokens=900)
            data = _minutes_data(raw)
            if _blank_minutes(data) and len(transcript.strip()) > 80:
                # small models sometimes return the empty shape for a transcript they find hard (Hindi in
                # Devanagari, for one): ask once more, plainly
                step.detail += ", asked again after empty minutes"
                raw2 = await a.llm.chat(messages + [
                    {"role": "assistant", "content": raw},
                    {"role": "user", "content": "That is empty, but people did talk in this meeting. Write the title, "
                                                "the overview, the key points and the decisions from the transcript "
                                                "above. JSON only, same shape."},
                ], json_mode=True, temperature=0.3, max_tokens=900)
                data2 = _minutes_data(raw2)
                if not _blank_minutes(data2):
                    data = data2
        return _normalize_summary(data)


def _minutes_data(raw: str) -> dict[str, Any]:
    try:
        data = parse_json(raw)
        if not isinstance(data, dict):
            raise LLMError("summary is not an object")
        return data
    except LLMError:
        return {"title": "Meeting summary", "overview": raw.strip()}


def _blank_minutes(data: dict[str, Any]) -> bool:
    return not str(data.get("overview") or "").strip() and not data.get("key_points") and not data.get("decisions")


# ============================================================================ media specialists (live sessions)
class ListeningAgent:
    """Cuts the live audio stream into utterances with a VAD segmenter."""

    name = "listening"

    def __init__(self, segmenter, log: ActivityLog, engine: str = "energy"):  # noqa: ANN001
        self.segmenter = segmenter
        self.log = log
        self.engine = engine

    async def feed(self, chunk: np.ndarray) -> list:
        if self.engine == "silero":  # neural VAD: keep the event loop free
            utts = await asyncio.to_thread(self.segmenter.feed, chunk)
        else:
            utts = self.segmenter.feed(chunk)
        for u in utts:
            self.log.record(self.name, "utterance", f"{u.duration_s:.1f} s of speech at {u.start_s:.1f} s ({self.engine} VAD)")
        return utts

    def flush(self):  # noqa: ANN201
        return self.segmenter.flush()


class TranscriptionAgent:
    name = "transcription"

    def __init__(self, stt, slots, log: ActivityLog):  # noqa: ANN001
        self.stt = stt
        self.slots = slots
        self.log = log

    async def transcribe(self, audio: np.ndarray, *, language: str | None, hotwords: str | None):  # noqa: ANN201
        seconds = audio.size / SAMPLE_RATE
        async with self.log.step(self.name, "transcribe", f"{seconds:.1f} s of audio") as step:
            async with self.slots:
                tr = await self.stt.transcribe(audio, language=language, hotwords=hotwords)
            if tr.text:
                step.detail = f"{seconds:.1f} s of audio -> {len(tr.text.split())} word(s)" + (
                    f" [{tr.language}]" if tr.language else "")
            else:
                step.detail, step.status = f"{seconds:.1f} s of audio -> no speech", "skipped"
        return tr


class VoiceAgent:
    name = "voice"

    def __init__(self, tts, log: ActivityLog, max_chars: int = 450):  # noqa: ANN001
        self.tts = tts
        self.log = log
        self.max_chars = max_chars

    async def synthesize(self, text: str) -> Speech:
        spoken = speakable(text, self.max_chars)
        async with self.log.step(self.name, "synthesize", f"{len(spoken)} chars") as step:
            speech = await self.tts.synthesize(spoken)
            step.detail = f"{len(spoken)} chars -> {speech.duration_s:.1f} s of speech"
        return speech


class MemoryAgent:
    """Feeds transcript lines into semantic memory (embeddings), in the background."""

    name = "memory"

    def __init__(self, semantic: SemanticMemory | None):
        self.semantic = semantic

    async def remember(self, speaker: str, text: str, offset_s: float = 0.0) -> None:
        if self.semantic is not None:
            await self.semantic.add_line(speaker, text, offset_s)

    async def flush(self) -> None:
        if self.semantic is not None:
            await self.semantic.flush()

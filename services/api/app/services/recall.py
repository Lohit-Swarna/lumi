"""Ask your meetings: answers about past meetings from their stored passages (``POST /api/memory/ask``).

interfaces.md v3, "Asking about past meetings". Lumi searches across meetings in two ways and merges
the results:

* semantic: the question's embedding against every stored transcript passage (``VectorStore.search_many``,
  pgvector in SQL or numpy over JSON vectors), when an embedding model is available;
* keywords: the question's content words against notes, summaries, action items and transcript lines,
  so recall still works with no embedding model at all.

The model then answers from the numbered passages only; ``[n]`` markers that do not name a supplied
passage are removed, and only cited passages are returned as citations. With nothing relevant the
answer is "I couldn't find that in your meetings."
"""
from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any

from ..agent import prompts as P
from ..agent.activity import ActivityLog
from ..agent.semantic import EmbeddingError
from ..agent.specialists import normalize_citations
from ..db import Meeting, as_utc
from ..llm.base import LLMError

log = logging.getLogger(__name__)

NOTHING = "I couldn't find that in your meetings."
SEMANTIC_MIN = 0.45
KEYWORD_MIN = 0.3
MAX_PASSAGES = 6
_STOP = {"the", "and", "what", "when", "who", "whom", "how", "why", "did", "does", "was", "were", "are", "for", "with",
         "that", "this", "about", "our", "you", "your", "have", "has", "had", "from", "they", "there", "which", "will",
         "can", "could", "would", "should", "any", "all", "meeting", "meetings", "call", "calls", "say", "said",
         "tell", "told", "talk", "talked", "discuss", "discussed", "last", "past", "time", "lumi", "where", "into",
         "been", "being", "some", "its", "not", "but", "out", "get", "got", "let", "lets", "us", "we", "me", "is"}
_CITE = re.compile(r"\[(\d+)\]")


def _terms(text: str) -> set[str]:
    return {w[:5] for w in re.findall(r"[a-z0-9]{3,}", text.lower()) if w not in _STOP}


@dataclass
class Found:
    text: str
    score: float
    meeting_id: str
    offset_s: float | None = None
    kind: str = "transcript"  # transcript | notes | summary | action_item


class MeetingRecall:
    def __init__(self, services):  # noqa: ANN001
        self.s = services

    def _meetings(self, meeting_ids: list[str] | None, days: int | None) -> list[Meeting]:
        since = datetime.now(timezone.utc) - timedelta(days=days) if days else None
        return self.s.db.meetings_by_ids(meeting_ids, since)

    async def _semantic(self, question: str, ids: list[str]) -> list[Found]:
        emb, store = self.s.embedder, self.s.vector_store
        if emb is None or store is None:
            return []
        try:
            (vec,) = await emb.embed([question])
        except EmbeddingError as e:
            log.info("recall without embeddings: %s", e)
            return []
        except Exception as e:  # noqa: BLE001 - recall must still work from keywords
            log.info("recall without embeddings: %s", type(e).__name__)
            return []
        return [Found(p.text, p.score, p.meeting_id, p.offset_s) for p in store.search_many(vec, emb.model, 12, ids)
                if p.score >= SEMANTIC_MIN]

    def _keyword(self, question: str, meetings: list[Meeting]) -> list[Found]:
        q = _terms(question)
        if not q:
            return []
        found: list[Found] = []

        def consider(text: str, mid: str, kind: str, offset: float | None = None) -> None:
            if not text or not text.strip():
                return
            hits = len(q & _terms(text))
            score = hits / len(q)
            if hits and score >= KEYWORD_MIN:
                found.append(Found(text.strip(), round(min(0.99, 0.4 + 0.5 * score), 3), mid, offset, kind))

        for m in meetings:
            for line in re.split(r"\n+", m.running_summary or ""):
                consider(line.strip(" -*•"), m.id, "notes")
            s = m.summary or {}
            consider(s.get("overview", ""), m.id, "summary")
            for key in ("key_points", "decisions", "open_questions"):
                for x in s.get(key) or []:
                    consider(str(x), m.id, "summary")
            for a in m.action_items or []:
                who = f"{a.get('owner')}: " if a.get("owner") else ""
                due = f" (due {a['due']})" if a.get("due") else ""
                consider(f"Action item: {who}{a.get('text', '')}{due}", m.id, "action_item")
            for seg in self.s.db.segments(m.id):
                if seg.source in ("audio", "chat"):
                    consider(f"{seg.speaker}: {seg.text}", m.id, "transcript", seg.offset_s)
        return found

    async def ask(self, question: str, meeting_ids: list[str] | None = None, days: int | None = None) -> dict[str, Any]:
        t0 = time.perf_counter()
        activity = ActivityLog(self.s.db, self.s.bus, None)
        meetings = self._meetings(meeting_ids, days)
        by_id = {m.id: m for m in meetings}
        out: dict[str, Any] = {"answer": NOTHING, "citations": [], "searched_meetings": len(meetings)}
        if not meetings:
            activity.record("memory", "ask", "no meetings to search", 0, "skipped")
            return out
        found = await self._semantic(question, list(by_id)) + self._keyword(question, meetings)
        passages: list[Found] = []
        seen: set[tuple[str, str]] = set()
        for f in sorted(found, key=lambda f: -f.score):
            key = (f.meeting_id, f.text[:80].lower())
            if f.meeting_id not in by_id or key in seen:
                continue
            seen.add(key)
            passages.append(f)
            if len(passages) >= MAX_PASSAGES:
                break
        if not passages:
            activity.record("memory", "ask", f"nothing relevant in {len(meetings)} meeting(s)",
                            int((time.perf_counter() - t0) * 1000), "skipped")
            return out
        block = "\n".join(f"[{i}] ({_label(by_id[p.meeting_id])}) {p.text[:600]}" for i, p in enumerate(passages, 1))
        try:
            async with self.s.llm_slots:
                raw = await self.s.llm.chat([
                    {"role": "system", "content": P.MEMORY_ANSWER_SYSTEM.format(today=date.today().isoformat())},
                    {"role": "user", "content": P.MEMORY_ANSWER_USER.format(passages=block, question=question)},
                ], temperature=0.1, max_tokens=400)
            answer = normalize_citations(raw.strip(), len(passages))
        except LLMError as e:
            log.info("memory answer fell back to the best passage: %s", e)
            answer = f"The closest thing I found: \"{passages[0].text[:300]}\" [1]"
        if not answer or "couldn't find" in answer.lower() or "could not find" in answer.lower():
            answer, cited = NOTHING, []
        else:
            cited = sorted({int(n) for n in _CITE.findall(answer)})
        out["answer"] = answer
        out["citations"] = [_citation(i, passages[i - 1], by_id[passages[i - 1].meeting_id]) for i in cited]
        activity.record("memory", "ask", f"{len(passages)} passage(s) from {len({p.meeting_id for p in passages})} "
                                         f"meeting(s), {len(cited)} cited", int((time.perf_counter() - t0) * 1000))
        return out


def _when(m: Meeting) -> datetime | None:
    return as_utc(m.started_at or m.created_at)


def _label(m: Meeting) -> str:
    d = _when(m)
    return f"{m.title or 'Meeting'}, {d.date().isoformat() if d else 'unknown date'}"


def _citation(index: int, p: Found, m: Meeting) -> dict[str, Any]:
    d = _when(m)
    return {"index": index, "meeting_id": m.id, "title": m.title or "Meeting", "date": d.isoformat() if d else None,
            "offset_s": round(p.offset_s, 2) if p.offset_s is not None else None, "quote": p.text[:400],
            "kind": p.kind}

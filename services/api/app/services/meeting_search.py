"""Search across meetings (``GET /api/search?q=&limit=``, interfaces.md v4).

Plain keyword search over everything Lumi keeps: transcript lines (spoken, chat, screen descriptions),
notes and summaries, action items and docs/whiteboards. Transcript rows are pre-filtered in SQL
(``LIKE`` on each term), the rest is scored in Python:

* every query term found counts (whole word 1.0, word prefix 0.6, inside a word 0.3),
* all terms present: +1; the exact phrase present: +2,
* a small boost for notes, action items and docs over single transcript lines, and for recent meetings.

Results carry a snippet of about 160 characters around the first match.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import or_, select

from ..db import Artifact, Meeting, Segment, as_utc

MAX_TERMS = 8
SNIPPET = 160
KIND_BOOST = {"notes": 0.4, "action_item": 0.5, "doc": 0.4, "transcript": 0.0}
_WORD = re.compile(r"[\w'-]+", re.U)


def terms_of(q: str) -> list[str]:
    seen: list[str] = []
    for w in _WORD.findall((q or "").lower()):
        w = w.strip("'-")
        if len(w) >= 2 and w not in seen:
            seen.append(w)
    return seen[:MAX_TERMS]


def score_text(text: str, terms: list[str], phrase: str) -> tuple[float, int]:
    """(score, index of the first match) for ``text``; score 0 when no term matches."""
    low = text.lower()
    score, first, hits = 0.0, -1, 0
    for t in terms:
        i = low.find(t)
        if i < 0:
            continue
        hits += 1
        whole = re.search(rf"(?<![\w]){re.escape(t)}(?![\w])", low)
        prefix = re.search(rf"(?<![\w]){re.escape(t)}", low)
        score += 1.0 if whole else (0.6 if prefix else 0.3)
        pos = (whole or prefix).start() if (whole or prefix) else i
        first = pos if first < 0 else min(first, pos)
    if hits == 0:
        return 0.0, -1
    if hits == len(terms) and len(terms) > 1:
        score += 1.0
    if phrase and len(terms) > 1 and phrase in " ".join(low.split()):
        score += 2.0
    return score, first


def snippet(text: str, at: int, width: int = SNIPPET) -> str:
    text = " ".join(text.split())
    if len(text) <= width:
        return text
    at = max(0, min(at, len(text) - 1))
    start = max(0, at - width // 3)
    end = min(len(text), start + width)
    start = max(0, end - width)
    cut = text[start:end]
    if start > 0:
        cut = "…" + cut[cut.find(" ") + 1:] if " " in cut[:20] else "…" + cut
    if end < len(text):
        cut = (cut[: cut.rfind(" ")] if " " in cut[-20:] else cut) + "…"
    return cut


@dataclass
class Hit:
    meeting_id: str
    kind: str
    text: str
    score: float
    at: int
    offset_s: float | None = None


def _artifact_text(a: Artifact) -> str:
    c = a.content or {}
    if a.kind == "whiteboard":
        return "\n".join(str(n.get("text", "")) for n in (c.get("notes") or []) if isinstance(n, dict))
    return str(c.get("markdown") or "")


def search(db, q: str, limit: int = 20, meetings_scan: int = 1000) -> dict[str, Any]:  # noqa: ANN001
    terms = terms_of(q)
    if not terms:
        return {"results": [], "query": q}
    phrase = " ".join(" ".join(q.lower().split()).split()[:12])
    meetings = {m.id: m for m in db.list_meetings(limit=meetings_scan)}
    hits: list[Hit] = []

    def consider(mid: str, kind: str, text: str, offset: float | None = None) -> None:
        if not text or not text.strip():
            return
        sc, at = score_text(text, terms, phrase)
        if sc > 0:
            hits.append(Hit(mid, kind, text, sc + KIND_BOOST.get(kind, 0.0), at, offset))

    for m in meetings.values():
        for line in re.split(r"\n+", m.running_summary or ""):
            consider(m.id, "notes", line.strip(" -*•"))
        s = m.summary or {}
        consider(m.id, "notes", str(s.get("overview") or ""))
        for key in ("key_points", "decisions", "open_questions"):
            for x in s.get(key) or []:
                consider(m.id, "notes", str(x))
        for a in m.action_items or []:
            who = f"{a.get('owner')}: " if a.get("owner") else ""
            due = f" (due {a['due']})" if a.get("due") else ""
            consider(m.id, "action_item", f"{who}{a.get('text', '')}{due}")
    with db.session() as s:
        conds = [Segment.text.ilike(f"%{t}%") for t in terms]
        rows = s.scalars(select(Segment).where(Segment.source.in_(("audio", "chat", "screen")), or_(*conds))
                         .order_by(Segment.id.desc()).limit(3000)).all()
        for seg in rows:
            if seg.meeting_id in meetings:
                consider(seg.meeting_id, "transcript", f"{seg.speaker}: {seg.text}", seg.offset_s)
        arts = s.scalars(select(Artifact).order_by(Artifact.updated_at.desc()).limit(2000)).all()
        for a in arts:
            if a.meeting_id in meetings:
                consider(a.meeting_id, "doc", f"{a.title}\n{_artifact_text(a)}")

    now = datetime.now(timezone.utc)

    def recency(m: Meeting) -> float:
        d = as_utc(m.started_at or m.created_at)
        if d is None:
            return 0.0
        days = max(0.0, (now - d).total_seconds() / 86400)
        return 0.5 / (1.0 + days / 30.0)

    hits.sort(key=lambda h: -(h.score + recency(meetings[h.meeting_id])))
    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for h in hits:
        key = (h.meeting_id, h.text[:80].lower())
        if key in seen:
            continue
        seen.add(key)
        m = meetings[h.meeting_id]
        d = as_utc(m.started_at or m.created_at)
        out.append({"meeting_id": m.id, "title": m.title or "Meeting", "date": d.isoformat() if d else None,
                    "kind": h.kind, "offset_s": round(h.offset_s, 2) if h.offset_s is not None else None,
                    "snippet": snippet(h.text, h.at), "score": round(h.score + recency(m), 3)})
        if len(out) >= limit:
            break
    return {"results": out, "query": q}

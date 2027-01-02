"""What a share contains: the parts of a meeting the person ticked, and nothing else.

Pure functions over the meeting's stored fields, so the same ``ShareContent`` feeds every renderer and
the preview shows exactly what is sent. There is never audio (Lumi stores none); the transcript is
only included when the person ticks it.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Iterable

PARTS = ("summary", "decisions", "action_items", "questions", "notes", "docs", "transcript")
FOOTER = "Notes taken with Lumi, an AI assistant. No audio was recorded."


@dataclass
class ShareContent:
    title: str
    date: str = ""
    overview: str = ""
    key_points: list[str] = field(default_factory=list)
    decisions: list[str] = field(default_factory=list)
    action_items: list[dict[str, str]] = field(default_factory=list)  # {id, text, owner, due}
    questions: list[str] = field(default_factory=list)
    notes: str = ""
    docs: list[tuple[str, str]] = field(default_factory=list)  # (title, markdown)
    transcript: list[tuple[str, str]] = field(default_factory=list)  # (speaker, text)
    guests: list[str] = field(default_factory=list)  # outside attendees (only for the preview's warning)

    def is_empty(self) -> bool:
        return not (self.overview or self.key_points or self.decisions or self.action_items or self.questions
                    or self.notes or self.docs or self.transcript)


def _strs(values: Any) -> list[str]:
    return [str(x).strip() for x in (values or []) if str(x or "").strip()]


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def meeting_title(m: Any) -> str:
    s = m.summary if isinstance(getattr(m, "summary", None), dict) else {}
    return (getattr(m, "title", "") or "").strip() or str(s.get("title") or "").strip() or "Meeting"


def meeting_date(m: Any) -> str:
    when = _as_utc(getattr(m, "started_at", None) or getattr(m, "created_at", None))
    return f"{when:%b} {when.day}, {when.year}" if when else ""


def open_action_items(m: Any) -> list[dict[str, str]]:
    """Open action items with a stable id (the meeting's own list; an older meeting's summary list)."""
    out: list[dict[str, str]] = []
    items = [i for i in (getattr(m, "action_items", None) or []) if isinstance(i, dict)]
    if items:
        for n, i in enumerate(items):
            if i.get("done") or not str(i.get("text") or "").strip():
                continue
            out.append({"id": str(i.get("id") or f"item-{n}"), "text": str(i["text"]).strip(),
                        "owner": str(i.get("owner") or "").strip(), "due": str(i.get("due") or "").strip()})
        return out
    s = m.summary if isinstance(getattr(m, "summary", None), dict) else {}
    for n, a in enumerate(s.get("action_items") or []):
        if isinstance(a, dict) and str(a.get("task") or "").strip():
            out.append({"id": f"summary-{n}", "text": str(a["task"]).strip(), "owner": str(a.get("owner") or "").strip(),
                        "due": str(a.get("due") or "").strip()})
    return out


def default_include(m: Any) -> dict[str, bool]:
    """What a share holds unless the person changes it: the summary, decisions, action items and open
    questions; the live notes only when there is no summary yet. Never docs or the transcript."""
    s = m.summary if isinstance(getattr(m, "summary", None), dict) else {}
    has_summary = bool(str(s.get("overview") or "").strip() or _strs(s.get("key_points")))
    return {"summary": True, "decisions": True, "action_items": True, "questions": True,
            "notes": not has_summary, "docs": False, "transcript": False}


def normalize_include(m: Any, include: dict[str, Any] | None) -> dict[str, bool]:
    base = default_include(m)
    for k, v in (include or {}).items():
        if k in base:
            base[k] = bool(v)
    return base


def build(m: Any, include: dict[str, bool], *, artifacts: Iterable[Any] = (), segments: Iterable[Any] = (),
          item_ids: Iterable[str] | None = None) -> ShareContent:
    """The parts of meeting ``m`` that ``include`` asks for. ``item_ids`` narrows the action items."""
    s = m.summary if isinstance(getattr(m, "summary", None), dict) else {}
    c = ShareContent(title=meeting_title(m), date=meeting_date(m),
                     guests=_strs(getattr(m, "guests", None)))
    if include.get("summary"):
        c.overview = str(s.get("overview") or "").strip()
        c.key_points = _strs(s.get("key_points"))
    if include.get("decisions"):
        c.decisions = _strs(s.get("decisions"))
    if include.get("action_items"):
        items = open_action_items(m)
        if item_ids is not None:
            wanted = set(item_ids)
            items = [i for i in items if i["id"] in wanted]
        c.action_items = items
    if include.get("questions"):
        c.questions = _strs(s.get("open_questions"))
    if include.get("notes"):
        c.notes = (getattr(m, "running_summary", "") or "").strip()
    if include.get("docs"):
        for a in artifacts:
            if getattr(a, "status", "") != "ready":
                continue
            content = getattr(a, "content", None) or {}
            if a.kind == "whiteboard":
                lines = [f"- {n.get('text', '')}" for n in (content.get("notes") or []) if str(n.get("text") or "").strip()]
                body = "\n".join(lines)
            else:
                body = str(content.get("markdown") or "").strip()
            if body:
                c.docs.append((a.title or ("Whiteboard" if a.kind == "whiteboard" else "Doc"), body))
    if include.get("transcript"):
        for seg in segments:
            text = (getattr(seg, "text", "") or "").strip()
            if text and getattr(seg, "source", "audio") != "assistant":
                c.transcript.append((getattr(seg, "speaker", "") or "Participant", text))
    return c


def format_item(i: dict[str, str]) -> str:
    who = f"{i['owner']}: " if i.get("owner") else ""
    due = f" (due {i['due']})" if i.get("due") else ""
    return f"{who}{i.get('text', '')}{due}"

"""What a phone may read: a trimmed, read-only copy of the meeting page data.

Left out on purpose: meeting links (they can carry passcodes), bot and tool settings, guest lists,
diagnostics and anything that changes data.
"""
from __future__ import annotations

from typing import Any

from ..db import Database, Meeting

LIST_LIMIT = 300
OVERVIEW_CHARS = 220


def _title(m: Meeting) -> str:
    summary = m.summary or {}
    if summary.get("title") and m.status == "ended":
        return str(summary["title"])
    return m.title or "Untitled meeting"


def _items(m: Meeting) -> list[dict[str, Any]]:
    items = []
    for a in m.action_items or []:
        text = str(a.get("text") or a.get("task") or "").strip()
        if text:
            items.append({"text": text, "owner": str(a.get("owner") or ""), "due": str(a.get("due") or ""),
                          "done": bool(a.get("done"))})
    if items:
        return items
    for a in (m.summary or {}).get("action_items") or []:
        if isinstance(a, dict) and str(a.get("task") or "").strip():
            items.append({"text": str(a["task"]).strip(), "owner": str(a.get("owner") or ""),
                          "due": str(a.get("due") or ""), "done": False})
    return items


def meeting_card(m: Meeting) -> dict[str, Any]:
    data = m.to_dict()
    overview = str((m.summary or {}).get("overview") or "").strip()
    if len(overview) > OVERVIEW_CHARS:
        overview = overview[:OVERVIEW_CHARS].rsplit(" ", 1)[0] + "…"
    return {"id": m.id, "title": _title(m), "status": m.status, "platform": m.platform, "mode": m.mode or "bot",
            "created_at": data["created_at"], "started_at": data["started_at"], "ended_at": data["ended_at"],
            "participants": list(m.participants or []), "overview": overview,
            "open_items": sum(1 for a in _items(m) if not a["done"])}


def list_meetings(db: Database, limit: int = LIST_LIMIT) -> list[dict[str, Any]]:
    return [meeting_card(m) for m in db.list_meetings(limit=max(1, min(int(limit), LIST_LIMIT)))]


def meeting_detail(db: Database, meeting_id: str) -> dict[str, Any] | None:
    if not isinstance(meeting_id, str) or len(meeting_id) > 64:
        return None
    m = db.get_meeting(meeting_id)
    if m is None:
        return None
    summary = m.summary if isinstance(m.summary, dict) else None
    segments = [{"id": s.id, "offset_s": round(s.offset_s, 1), "speaker": s.speaker, "source": s.source,
                 "text": s.text, "translation": s.translation or ""}
                for s in db.segments(meeting_id)]
    artifacts = []
    for a in db.artifacts(meeting_id):
        if a.status != "ready":
            continue
        content = a.content or {}
        if a.kind == "whiteboard":
            notes = [{"text": str(n.get("text") or ""), "group": str(n.get("group") or "")}
                     for n in content.get("notes") or [] if isinstance(n, dict)]
            artifacts.append({"id": a.id, "kind": "whiteboard", "title": a.title, "notes": notes,
                              "groups": [str(g.get("title") if isinstance(g, dict) else g)
                                         for g in content.get("groups") or []]})
        else:
            artifacts.append({"id": a.id, "kind": "doc", "title": a.title, "markdown": str(content.get("markdown") or "")})
    answers = [{"id": i.id, "question": i.question, "answer": i.answer, "asked_by": i.asked_by,
                "created_at": i.to_dict()["created_at"]}
               for i in db.interactions(meeting_id) if i.answer and (i.status or "answered") == "answered"]
    return {"meeting": meeting_card(m), "summary": summary, "notes": m.running_summary or "",
            "action_items": _items(m), "segments": segments, "artifacts": artifacts, "answers": answers}

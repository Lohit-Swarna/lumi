"""A meeting's editable notes and action items, shared by the live session and the API.

interfaces.md v3, "Meeting object additions": a person's edit of the notes locks them (Lumi stops
rewriting them until they are unlocked); action items merge what Lumi finds with what people wrote,
under the rules in :mod:`app.agent.action_items`.
"""
from __future__ import annotations

from typing import Any

from ..agent.action_items import apply_person_edit, format_item, merge_extracted, open_items
from ..db import Meeting

NO_NOTES = "Nothing has been discussed yet."


def publish_notes(svc, m: Meeting) -> None:  # noqa: ANN001
    svc.bus.publish(m.id, "notes", {"notes": m.running_summary or "", "locked": bool(m.notes_locked)})


def publish_items(svc, m: Meeting) -> None:  # noqa: ANN001
    svc.bus.publish(m.id, "action_items", {"items": [dict(i) for i in (m.action_items or [])]})


def set_notes(svc, meeting_id: str, notes: str) -> Meeting | None:  # noqa: ANN001
    """A person's edit: store it and lock the notes."""
    m = svc.db.update_meeting(meeting_id, running_summary=notes, notes_locked=True)
    if m is not None:
        publish_notes(svc, m)
        svc.bus.publish(m.id, "status", m.to_dict())
    return m


def unlock_notes(svc, meeting_id: str) -> Meeting | None:  # noqa: ANN001
    m = svc.db.update_meeting(meeting_id, notes_locked=False)
    if m is not None:
        publish_notes(svc, m)
        svc.bus.publish(m.id, "status", m.to_dict())
    return m


def save_lumi_notes(svc, meeting_id: str, notes: str) -> Meeting | None:  # noqa: ANN001
    """Notes Lumi wrote; ignored while a person's edit locks them."""
    def apply(m: Meeting) -> bool:
        if m.notes_locked or (m.running_summary or "") == notes:
            return False
        m.running_summary = notes
        return True
    m, changed = svc.db.mutate_meeting(meeting_id, apply)
    if m is not None and changed:
        publish_notes(svc, m)
    return m


def merge_lumi_items(svc, meeting_id: str, found: list[Any], removed: list[str] | None = None) -> tuple[Meeting | None, bool]:  # noqa: ANN001,E501
    """Merge action items Lumi found; publishes ``action_items`` when the list changed."""
    def apply(m: Meeting) -> bool:
        items, changed = merge_extracted(list(m.action_items or []), found, removed or [])
        if changed:
            m.action_items = items
        return changed
    m, changed = svc.db.mutate_meeting(meeting_id, apply)
    if m is not None and changed:
        publish_items(svc, m)
    return m, bool(changed)


def save_person_items(svc, meeting_id: str, sent: list[dict[str, Any]]) -> tuple[Meeting | None, list[str]]:  # noqa: ANN001
    """A person's saved list; returns (meeting, texts of Lumi items they deleted)."""
    def apply(m: Meeting) -> list[str]:
        items, removed = apply_person_edit(list(m.action_items or []), sent)
        m.action_items = items
        return removed
    m, removed = svc.db.mutate_meeting(meeting_id, apply)
    if m is not None:
        publish_items(svc, m)
    return m, removed or []


def recap_text(notes: str, items: list[dict[str, Any]]) -> str:
    parts = [f"Recap so far:\n{(notes or '').strip() or NO_NOTES}"]
    todo = open_items(items)
    if todo:
        parts.append("Open action items:\n" + "\n".join(f"- {format_item(i)}" for i in todo))
    return "\n\n".join(parts)

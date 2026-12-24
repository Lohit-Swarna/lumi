"""Cross-meeting memory (interfaces.md v4, "In-meeting intelligence"; setting ``memory.cross_meeting``).

At the start of a meeting and whenever its participants change, the notes, decisions and open action
items of the last :data:`MAX_MEETINGS` ended meetings that share at least one participant with this one
(Lumi itself and the owner don't count) become the context block "Earlier meetings with these people".
The block is passed to the model as untrusted data (:func:`app.agent.untrusted.wrap`), like everything
people said.
"""
from __future__ import annotations

import re
from typing import Any, Iterable

from ..agent.action_items import format_item, open_items
from ..db import Meeting, as_utc

MAX_MEETINGS = 5
SCAN = 300  # how many recent meetings are looked at
PER_MEETING_CHARS = 1200
TOTAL_CHARS = 4000


def _norm(name: str) -> str:
    name = re.sub(r"\s*[(\[][^)\]]*[)\]]", " ", name or "")
    return " ".join(re.findall(r"[^\W\d_]+(?:['-][^\W\d_]+)*", name.lower()))


def people(names: Iterable[str], exclude: Iterable[str] = ()) -> set[str]:
    """Normalised participant names, without Lumi, the owner and the apps' own labels for the user."""
    skip = {_norm(x) for x in exclude if x} | {"you", "me", "others", "participant", ""}
    return {k for k in (_norm(str(n)) for n in (names or [])) if k not in skip}


def related_meetings(db, current_id: str, participants: Iterable[str], exclude: Iterable[str],  # noqa: ANN001
                     limit: int = MAX_MEETINGS) -> list[tuple[Meeting, set[str]]]:
    """Ended meetings (newest first) sharing at least one participant, with the shared names."""
    exclude = list(exclude)
    mine = people(participants, exclude)
    if not mine:
        return []
    out: list[tuple[Meeting, set[str]]] = []
    for m in db.list_meetings(limit=SCAN):
        if m.id == current_id or m.status != "ended":
            continue
        shared = mine & people(m.participants or [], exclude)
        if shared:
            out.append((m, shared))
            if len(out) >= limit:
                break
    return out


def _meeting_block(m: Meeting, shared: set[str], names: dict[str, str]) -> str:
    when = as_utc(m.started_at or m.created_at)
    head = f"## {m.title or 'Meeting'} ({when.date().isoformat() if when else 'unknown date'})"
    who = ", ".join(sorted(names.get(s, s.title()) for s in shared))
    lines = [head, f"With: {who}"]
    summary: dict[str, Any] = m.summary or {}
    notes = (m.running_summary or "").strip() or str(summary.get("overview") or "").strip()
    if notes:
        lines.append("Notes: " + " ".join(notes.split())[:600])
    decisions = [str(d) for d in (summary.get("decisions") or []) if str(d).strip()]
    if decisions:
        lines.append("Decisions:\n" + "\n".join(f"- {d}" for d in decisions[:8]))
    todo = open_items(list(m.action_items or []))
    if todo:
        lines.append("Open action items:\n" + "\n".join(f"- {format_item(i)}" for i in todo[:8]))
    return "\n".join(lines)[:PER_MEETING_CHARS]


def earlier_context(db, current_id: str, participants: Iterable[str], exclude: Iterable[str]) -> tuple[str, list[str]]:  # noqa: ANN001,E501
    """(the "Earlier meetings with these people" text, the meeting ids it came from)."""
    participants = list(participants)
    found = related_meetings(db, current_id, participants, exclude)
    if not found:
        return "", []
    names = {_norm(p): " ".join(str(p).split()) for p in participants}
    blocks: list[str] = []
    total = 0
    ids: list[str] = []
    for m, shared in found:
        b = _meeting_block(m, shared, names)
        if total + len(b) > TOTAL_CHARS:
            break
        blocks.append(b)
        ids.append(m.id)
        total += len(b) + 2
    return "\n\n".join(blocks), ids

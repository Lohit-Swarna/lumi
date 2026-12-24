"""Docs and whiteboards Lumi builds live from the conversation (interfaces.md v3, "Artifacts").

* :func:`artifact_kind` recognises an in-call request ("Lumi, draft a plan for the offsite" -> ``doc``;
  "Lumi, put our options on a whiteboard" -> ``whiteboard``) with plain rules, no model call;
* :class:`ArtifactAgent` drafts or revises the content with the language model;
* :func:`layout_board` places whiteboard notes deterministically in the 1200 x 800 board space
  (one column per group), and :func:`clean_content` validates what people save.
"""
from __future__ import annotations

import json
import math
import re
from typing import Any

from ..llm.base import LLMError, parse_json
from . import prompts as P
from .activity import ActivityLog
from .untrusted import wrap

BOARD_W, BOARD_H = 1200, 800
NOTE_W, NOTE_H = 160, 100
TOP, ROW_GAP = 60, 120
MAX_NOTES = 120
MAX_GROUPS = 6
MAX_MARKDOWN = 200_000
COLORS = ("yellow", "blue", "green", "pink", "purple", "orange")
DEFAULT_GROUPS = ["Ideas", "Decisions", "Open questions"]

_QUESTION = re.compile(r"^\W*(what|who|whom|whose|when|where|why|how|which|is|are|was|were|did|does|do)\b", re.I)
_BOARD_NOUN = r"(?:whiteboard|white board|brainstorm(?:ing)? board|board|sticky notes?|post-?its?)"
BOARD_HINT = re.compile(
    rf"\b(?:put|start|create|make|open|draw|map|add|lay|set up|brainstorm|capture|collect|jot|sketch|build)\b.*\b{_BOARD_NOUN}\b"
    r"|\b(?:whiteboard|brainstorm(?:ing)? board|sticky notes?)\b", re.I)
_DOC_NOUN = r"(?:doc|document|plan|agenda|brief|outline|proposal|memo|one-pager|spec|write-?up|checklist)"
DOC_HINT = re.compile(rf"\b(?:draft|write|start|create|make|prepare|put together|build|sketch out|jot down)\b"
                      rf".*\b{_DOC_NOUN}\b", re.I)
_LEAD = re.compile(r"^(?:(?:please|can you|could you|would you|let's|lets|go ahead and|now)\s+)*"
                   r"(?:draft|write|start|create|make|prepare|put together|open|build|sketch out|jot down|put|draw|map"
                   r"|add|lay out|set up|brainstorm|capture|collect|jot|sketch)\s+(?:up\s+|down\s+|out\s+)?", re.I)
_ARTICLE = re.compile(r"^(?:a|an|the|our|my|your|some|new|quick|short|first)\s+", re.I)


def artifact_kind(text: str) -> str | None:
    """``doc`` | ``whiteboard`` when the request asks Lumi to build one, else ``None``."""
    t = (text or "").strip()
    if not t or _QUESTION.match(t):
        return None
    if BOARD_HINT.search(t):
        return "whiteboard"
    if DOC_HINT.search(t):
        return "doc"
    return None


def _strip_articles(t: str) -> str:
    prev = None
    while prev != t:
        prev, t = t, _ARTICLE.sub("", t)
    return t


def _cap(t: str, fallback: str) -> str:
    t = " ".join(t.strip(" .,!?:;-\"'").split())[:80]
    return (t[:1].upper() + t[1:]) if t else fallback


def title_from_request(kind: str, request: str) -> str:
    """A short title from the request: "draft a plan for the offsite" -> "Plan for the offsite"."""
    t = " ".join((request or "").split()).strip(" .!?")
    if kind == "whiteboard":
        m = re.search(rf"\b{_BOARD_NOUN}\s+(?:for|of|about|on|with)\s+(.+)$", t, re.I)
        if m:
            return _cap(_strip_articles(m.group(1)), "Whiteboard")
        body = re.sub(rf"\s*\b(?:on|onto|in|into|to|as)\s+(?:a|an|the|our|some)?\s*(?:new\s+)?{_BOARD_NOUN}\b.*$", "", t,
                      flags=re.I)
        body = re.sub(rf"^.*?\b{_BOARD_NOUN}\b\s*", "", body, flags=re.I) if re.search(_BOARD_NOUN, body, re.I) else body
        body = _strip_articles(_LEAD.sub("", body))
        return _cap(body, "Whiteboard")
    m = re.search(rf"\b({_DOC_NOUN})\b\s*((?:for|of|on|about|covering|with)\s+.+)?$", t, re.I)
    if not m:
        return "Meeting doc"
    noun, tail = m.group(1), (m.group(2) or "").strip()
    if noun.lower() in ("doc", "document", "write-up", "writeup") and tail:
        return _cap(_strip_articles(re.sub(r"^\w+\s+", "", tail)), "Meeting doc")
    return _cap(f"{noun} {tail}".strip(), "Meeting doc")


# ------------------------------------------------------------------ content
def empty_content(kind: str) -> dict[str, Any]:
    return {"notes": [], "groups": []} if kind == "whiteboard" else {"markdown": ""}


def layout_board(groups: list[tuple[str, list[str]]]) -> dict[str, Any]:
    """Notes per group -> positioned notes: one column per group, rows top to bottom, extra
    sub-columns when a group has more notes than fit in one column."""
    groups = [(name, notes) for name, notes in groups if name][:MAX_GROUPS] or [(DEFAULT_GROUPS[0], [])]
    col_w = BOARD_W / len(groups)
    per_col = max(1, (BOARD_H - TOP) // ROW_GAP)
    out_notes: list[dict[str, Any]] = []
    n = 0
    for gi, (name, notes) in enumerate(groups):
        notes = notes[: max(0, MAX_NOTES - n)]
        subcols = max(1, math.ceil(len(notes) / per_col))
        sub_w = col_w / subcols
        for i, text in enumerate(notes):
            sub, row = divmod(i, per_col)
            x = gi * col_w + sub * sub_w + max(0.0, (sub_w - NOTE_W) / 2)
            n += 1
            out_notes.append({"id": f"n{n}", "text": text, "x": int(min(x, BOARD_W - NOTE_W // 2)),
                              "y": int(TOP + row * ROW_GAP), "color": COLORS[gi % len(COLORS)], "group": name})
    return {"notes": out_notes, "groups": [name for name, _ in groups]}


def _note_text(value: Any) -> str:
    return " ".join(str(value or "").split())[:300]


def clean_content(kind: str, content: Any) -> dict[str, Any]:
    """Validate content a person saves. Raises ValueError with a readable message."""
    if not isinstance(content, dict):
        raise ValueError("content must be an object")
    if kind == "doc":
        md = content.get("markdown", "")
        if not isinstance(md, str):
            raise ValueError("content.markdown must be a string")
        if len(md) > MAX_MARKDOWN:
            raise ValueError("the document is too long")
        return {"markdown": md}
    notes = content.get("notes", [])
    groups = content.get("groups", [])
    if not isinstance(notes, list) or not isinstance(groups, list):
        raise ValueError("content.notes and content.groups must be lists")
    if len(notes) > 500 or len(groups) > 20:
        raise ValueError("too many notes or groups")
    out_groups = []
    for g in groups:
        name = _note_text(g)[:80]
        if name and name not in out_groups:
            out_groups.append(name)
    out_notes = []
    seen: set[str] = set()
    for i, raw in enumerate(notes):
        if not isinstance(raw, dict):
            raise ValueError("every note must be an object")
        nid = re.sub(r"[^\w-]", "", str(raw.get("id") or ""))[:40] or f"n{i + 1}"
        while nid in seen:
            nid += "x"
        seen.add(nid)
        try:
            x = float(raw.get("x", 0))
            y = float(raw.get("y", 0))
        except (TypeError, ValueError) as e:
            raise ValueError("note coordinates must be numbers") from e
        if not (math.isfinite(x) and math.isfinite(y)):
            raise ValueError("note coordinates must be numbers")
        color = str(raw.get("color") or "yellow")
        if not re.fullmatch(r"[a-z]{1,20}|#[0-9a-fA-F]{6}", color):
            raise ValueError(f"not a note color: {color[:30]!r}")
        group = _note_text(raw.get("group"))[:80]
        if group and group not in out_groups:
            out_groups.append(group)
        out_notes.append({"id": nid, "text": _note_text(raw.get("text")), "x": round(min(max(x, 0.0), BOARD_W), 1),
                          "y": round(min(max(y, 0.0), BOARD_H), 1), "color": color, "group": group})
    return {"notes": out_notes, "groups": out_groups}


def _board_groups(data: Any) -> list[tuple[str, list[str]]]:
    groups: list[tuple[str, list[str]]] = []
    for g in (data.get("groups") if isinstance(data, dict) else None) or []:
        if isinstance(g, dict):
            name = _note_text(g.get("name"))[:80]
            notes = [_note_text(n)[:200] for n in (g.get("notes") or []) if _note_text(n)]
        elif isinstance(g, str):
            name, notes = _note_text(g)[:80], []
        else:
            continue
        if name:
            groups.append((name, notes[:20]))
    return groups


def _keep_people_notes(current: dict[str, Any], drafted: dict[str, Any]) -> dict[str, Any]:
    """Revisions add to the board: notes already on it (moved or written by people) keep their place."""
    old = current.get("notes") or []
    if not old:
        return drafted
    have = {n.get("text", "").strip().lower() for n in old}
    groups = list(current.get("groups") or [])
    new_notes = list(old)
    taken = {(n.get("x"), n.get("y")) for n in old}
    i = len(old)
    for n in drafted["notes"]:
        if n["text"].strip().lower() in have:
            continue
        if n["group"] and n["group"] not in groups:
            groups.append(n["group"])
        x, y = n["x"], n["y"]
        while (x, y) in taken and y < BOARD_H - NOTE_H:
            y += ROW_GAP // 2
        taken.add((x, y))
        i += 1
        new_notes.append({**n, "id": f"n{i}", "y": y})
    return {"notes": new_notes, "groups": groups}


class ArtifactAgent:
    """Drafts and revises docs and whiteboards from the meeting context."""

    def __init__(self, llm, *, bot_name: str = "Lumi", activity: ActivityLog | None = None):  # noqa: ANN001
        self.llm = llm
        self.bot_name = bot_name
        self.activity = activity or ActivityLog()

    async def draft(self, kind: str, request: str, context: str, *, asker: str = "a participant", language: str = "",
                    current: dict[str, Any] | None = None) -> tuple[str, dict[str, Any]]:
        """-> (title suggested by the model, content). Raises LLMError when the model fails."""
        lang = P.language_name(language) if language else "the language of the meeting"
        if kind == "whiteboard":
            system = P.ARTIFACT_BOARD_SYSTEM.format(name=self.bot_name, language=lang)
            notes_json = json.dumps({'notes': (current or {}).get('notes', [])}, ensure_ascii=False)
            cur = (f"Current notes (JSON):\n{wrap(notes_json, 'whiteboard')}\n\n"
                   if current and current.get("notes") else "")
        else:
            system = P.ARTIFACT_DOC_SYSTEM.format(name=self.bot_name, language=lang)
            cur = (f"Current content:\n{wrap(current['markdown'], 'document')}\n\n"
                   if current and current.get("markdown") else "")
        user = P.ARTIFACT_USER.format(context=context or "(nothing said yet)", current=cur, asker=asker or "a participant",
                                      request=request)
        async with self.activity.step("answer", "artifact", f"{'revising' if cur else 'drafting'} a {kind}") as step:
            raw = await self.llm.chat([{"role": "system", "content": system}, {"role": "user", "content": user}],
                                      json_mode=True, temperature=0.3, max_tokens=1200)
            try:
                data = parse_json(raw)
            except LLMError:
                data = {"markdown": raw.strip()} if kind == "doc" and raw.strip() else None
            if not isinstance(data, dict):
                raise LLMError("the model did not return a usable draft")
            title = _note_text(data.get("title"))[:120]
            if kind == "whiteboard":
                drafted = layout_board(_board_groups(data))
                content = _keep_people_notes(current or {}, drafted) if current else drafted
                step.detail = f"whiteboard: {len(content['notes'])} note(s) in {len(content['groups'])} group(s)"
            else:
                md = data.get("markdown") if isinstance(data.get("markdown"), str) else ""
                if not md.strip():
                    raise LLMError("the model returned an empty document")
                content = {"markdown": md[:MAX_MARKDOWN]}
                step.detail = f"doc: {len(md)} chars"
        return title, content

"""Live action items: cleaning, de-duplication and merging (interfaces.md v3, "Meeting object additions").

Lumi extracts action items while the meeting runs and again from the final summary. People can edit
them at any time. The rules that keep their edits safe live here, as pure functions:

* Lumi adds new items and may fill in a missing owner or due date of its own unedited items;
* Lumi never rewrites or removes an item with ``source: "you"`` or ``edited: true``;
* ``done`` is never changed by Lumi;
* an item a person deleted is not added back (``removed`` holds the texts of deleted Lumi items).
"""
from __future__ import annotations

import difflib
import re
import uuid
from typing import Any, Iterable

MAX_ITEMS = 200
MAX_TEXT = 500
SIMILARITY = 0.85
_STOP = {"the", "a", "an", "to", "and", "of", "for", "on", "by", "with", "our", "we", "will", "should", "need", "needs"}


def new_item_id() -> str:
    return "a" + uuid.uuid4().hex[:8]


def normalize_text(text: str) -> str:
    """Lower case, no punctuation, no filler words: what two phrasings of one task have in common."""
    words = re.findall(r"[\w']+", (text or "").lower())
    return " ".join(w for w in words if w not in _STOP)


def similar(a: str, b: str) -> bool:
    na, nb = normalize_text(a), normalize_text(b)
    if not na or not nb:
        return na == nb
    if na == nb:
        return True
    if difflib.SequenceMatcher(None, na, nb).ratio() >= SIMILARITY:
        return True
    sa, sb = set(na.split()), set(nb.split())
    return len(sa & sb) / len(sa | sb) >= 0.8


def _str(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def clean_item(raw: Any, source: str = "lumi") -> dict[str, Any] | None:
    """A well-formed action item from model output or a request body (``None`` when it has no text)."""
    if isinstance(raw, str):
        raw = {"text": raw}
    if not isinstance(raw, dict):
        return None
    text = _str(raw.get("text") or raw.get("task"), MAX_TEXT)
    if not text:
        return None
    item_id = _str(raw.get("id"), 40)
    src = raw.get("source") if raw.get("source") in ("lumi", "you") else source
    return {"id": item_id or new_item_id(), "text": text, "owner": _str(raw.get("owner"), 120),
            "due": _str(raw.get("due"), 60), "done": bool(raw.get("done", False)), "source": src,
            "edited": bool(raw.get("edited", False))}


def _protected(item: dict[str, Any]) -> bool:
    return item.get("source") == "you" or bool(item.get("edited"))


def merge_extracted(existing: list[dict[str, Any]], extracted: Iterable[Any],
                    removed: Iterable[str] = ()) -> tuple[list[dict[str, Any]], bool]:
    """Merge items Lumi found into ``existing``; returns (items, changed)."""
    items = [dict(i) for i in existing]
    removed = list(removed)
    changed = False
    for raw in extracted:
        new = clean_item(raw, "lumi")
        if new is None:
            continue
        new.update(source="lumi", edited=False, done=False, id=new_item_id())
        if any(similar(new["text"], r) for r in removed):
            continue
        match = next((i for i in items if similar(i.get("text", ""), new["text"])), None)
        if match is not None:
            if not _protected(match):
                for key in ("owner", "due"):
                    if new[key] and not match.get(key):
                        match[key] = new[key]
                        changed = True
            continue
        if len(items) >= MAX_ITEMS:
            break
        items.append(new)
        changed = True
    return items, changed


def from_summary(summary: dict[str, Any] | None) -> list[dict[str, Any]]:
    """The final minutes' ``action_items`` ({owner, task, due}) as raw items."""
    out = []
    for a in (summary or {}).get("action_items") or []:
        if isinstance(a, dict) and str(a.get("task") or "").strip():
            out.append({"text": a.get("task"), "owner": a.get("owner", ""), "due": a.get("due", "")})
    return out


def apply_person_edit(existing: list[dict[str, Any]], sent: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[str]]:
    """The list a person saved (``PUT .../action-items``). Returns (items, texts of deleted Lumi items).

    Items keep ``source`` as sent (new items default to ``you``); a Lumi item whose text, owner or due
    date changed gets ``edited: true``.
    """
    by_id = {i.get("id"): i for i in existing}
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in sent[:MAX_ITEMS]:
        item = clean_item(raw, "you")
        if item is None or item["id"] in seen:
            continue
        old = by_id.get(item["id"])
        if old is not None:
            if "source" not in raw:
                item["source"] = old.get("source", "lumi")
            content_changed = any(item[k] != (old.get(k) or "") for k in ("text", "owner", "due"))
            item["edited"] = bool(old.get("edited")) or bool(raw.get("edited")) or (
                item["source"] == "lumi" and content_changed)
        else:
            if "source" not in raw:
                item["source"] = "you"
        seen.add(item["id"])
        out.append(item)
    removed = [i.get("text", "") for i in existing if i.get("id") not in seen and i.get("source") == "lumi"]
    return out, removed


def open_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [i for i in items if not i.get("done")]


def format_item(item: dict[str, Any]) -> str:
    who = f"{item['owner']}: " if item.get("owner") else ""
    due = f" (due {item['due']})" if item.get("due") else ""
    return f"{who}{item.get('text', '')}{due}"

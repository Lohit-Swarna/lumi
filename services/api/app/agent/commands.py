"""Slash commands: one list for the meeting chat, the app's Ask boxes and the help text.

Typed as ``/name argument`` in the call's chat or in Lumi's app. Who may use a command in a call follows the
meeting rules (interfaces.md v4): anyone may stop Lumi; guests may ask questions and read notes, but
actions for them (web search, a new doc or whiteboard, posting notes) wait for the owner's OK; the
follow-up email is drafted for the owner only and is never sent by Lumi.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Iterable


@dataclass(frozen=True)
class Command:
    name: str
    usage: str  # what follows the name, e.g. "<language> [text]"
    description: str
    aliases: tuple[str, ...] = ()
    in_call: bool = True  # typed in the meeting chat
    guests: str = "yes"  # yes | owner_ok (a guest's request waits for the owner) | owner_only
    examples: tuple[str, ...] = field(default=())


COMMANDS: tuple[Command, ...] = (
    Command("ask", "<question>", "Ask a question about the meeting or anything else",
            aliases=("q",), examples=("/ask what did we decide about pricing?",)),
    Command("summary", "", "The notes so far", aliases=("sum", "notes"), guests="owner_ok"),
    Command("actions", "", "The open action items: who does what, by when",
            aliases=("todo", "todos", "tasks", "action"), guests="owner_ok"),
    Command("recap", "", "Draft the follow-up email for the owner to check and send. Lumi never sends it",
            aliases=("followup", "follow-up", "email"), guests="owner_only"),
    Command("translate", "<language> [text]", "Translate the last few minutes, or the text you give",
            aliases=("tr",), examples=("/translate hi", "/translate Spanish see you on Friday")),
    Command("search", "<words>", "Find where something was said earlier in this meeting",
            aliases=("s", "find"), examples=("/search budget",)),
    Command("web", "<question>", "Search the web for an answer", aliases=("google", "websearch"),
            guests="owner_ok"),
    Command("doc", "<what to write>", "Start a shared doc", aliases=("document",), guests="owner_ok"),
    Command("board", "<what to put on it>", "Start a whiteboard", aliases=("whiteboard", "wb"), guests="owner_ok"),
    Command("screen", "", "Describe what's on the shared screen", aliases=("screenshot",)),
    Command("stop", "", "Stop listening right away. Anyone can use it", aliases=("stoplistening", "quit")),
    Command("help", "", "List the commands", aliases=("commands", "?")),
)

BY_NAME: dict[str, Command] = {}
for _c in COMMANDS:
    BY_NAME[_c.name] = _c
    for _a in _c.aliases:
        BY_NAME[_a] = _c

_SLASH = re.compile(r"^/([\w?-]+)(?:\s+(.*))?$", re.S)

# Translation of "the last few minutes" (``/translate hi`` with no text)
RECENT_MINUTES = 3
RECENT_MAX_CHARS = 2400


def resolve(text: str) -> tuple[Command, str] | None:
    """``("/tr hi hello")`` -> (translate, "hi hello"); None when the text is no known command."""
    m = _SLASH.match((text or "").strip())
    if not m:
        return None
    cmd = BY_NAME.get(m.group(1).lower())
    if cmd is None:
        return None
    return cmd, (m.group(2) or "").strip()


def is_command(text: str) -> bool:
    return resolve(text) is not None


def help_lines(*, in_call: bool = True) -> list[str]:
    out = []
    for c in COMMANDS:
        if in_call and not c.in_call:
            continue
        out.append(f"/{c.name}{' ' + c.usage if c.usage else ''}: {c.description}")
    return out


def help_text(name: str, *, in_call: bool = True) -> str:
    return (f"Commands you can type here (anyone can type /stop, or say \"{name}, stop listening\"):\n"
            + "\n".join(f"- {line}" for line in help_lines(in_call=in_call)))


def as_dicts() -> list[dict[str, object]]:
    return [{"name": c.name, "usage": c.usage, "description": c.description, "aliases": list(c.aliases),
             "in_call": c.in_call, "guests": c.guests, "examples": list(c.examples)} for c in COMMANDS]


# ----------------------------------------------------------------------------- helpers for the commands
def recent_text(lines: Iterable[object], *, minutes: int = RECENT_MINUTES, max_chars: int = RECENT_MAX_CHARS,
                now: datetime | None = None) -> str:
    """The transcript of the last ``minutes`` ("Speaker: text" lines), newest kept when it is too long.

    ``lines`` are memory lines (``speaker``, ``text``, ``at``) or anything with ``speaker`` and ``text``;
    lines without a time count as recent. Slash commands are left out."""
    now = now or datetime.now(timezone.utc)
    since = now - timedelta(minutes=minutes)
    picked: list[str] = []
    for ln in lines:
        text = str(getattr(ln, "text", "") or "").strip()
        if not text or text.startswith("/"):
            continue
        at = getattr(ln, "at", None)
        if isinstance(at, datetime) and at.tzinfo is not None and at < since:
            continue
        picked.append(f"{getattr(ln, 'speaker', '') or 'Someone'}: {text}")
    out: list[str] = []
    size = 0
    for line in reversed(picked):
        if size + len(line) + 1 > max_chars and out:
            break
        out.append(line[-max_chars:])
        size += len(line) + 1
    return "\n".join(reversed(out))


_WORD = re.compile(r"[\w']+", re.U)
_STOP = {"the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "was", "were", "it", "we",
         "i", "you", "that", "this", "what", "did", "do", "about", "said", "say", "when", "who"}


def clock(seconds: float | None) -> str:
    s = int(max(0, seconds or 0))
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    return f"{h}:{m:02d}:{sec:02d}" if h else f"{m}:{sec:02d}"


def find_in_transcript(segments: Iterable[object], query: str, *, limit: int = 5) -> list[object]:
    """The transcript lines (``text``, ``speaker``, ``offset_s``) that best match ``query``, in time order.

    Whole words, case-insensitive; an exact phrase counts most. Slash commands are never matches."""
    terms = [w for w in _WORD.findall(query.lower()) if w not in _STOP] or _WORD.findall(query.lower())
    if not terms:
        return []
    phrase = " ".join(query.lower().split())
    scored: list[tuple[float, int, object]] = []
    for i, seg in enumerate(segments):
        text = str(getattr(seg, "text", "") or "")
        if not text.strip() or text.lstrip().startswith("/"):
            continue
        low = text.lower()
        words = set(_WORD.findall(low))
        hits = sum(1 for t in terms if t in words or any(w.startswith(t) for w in words if len(t) >= 4))
        if not hits:
            continue
        score = hits / len(terms) + (1.0 if len(phrase) > 3 and phrase in low else 0.0)
        if hits == len(terms) or score >= 0.5:
            scored.append((score, i, seg))
    best = sorted(scored, key=lambda x: (-x[0], -x[1]))[:limit]
    return [s for _, _, s in sorted(best, key=lambda x: x[1])]


def search_reply(matches: list[object], query: str) -> str:
    if not matches:
        return f"I couldn't find \"{query}\" earlier in this meeting."
    out = [f"Earlier in this meeting, about \"{query}\":"]
    for seg in matches:
        text = " ".join(str(getattr(seg, "text", "")).split())
        if len(text) > 200:
            text = text[:197].rstrip() + "..."
        out.append(f"- {clock(getattr(seg, 'offset_s', 0))} {getattr(seg, 'speaker', '') or 'Someone'}: {text}")
    return "\n".join(out)


def notes_reply(notes: str) -> str:
    notes = (notes or "").strip()
    return f"Notes so far:\n{notes}" if notes else "There are no notes yet. Try again in a minute or two."


def actions_reply(items: list[dict[str, object]]) -> str:
    from ..services.workspace import format_item, open_items
    todo = open_items(items)
    if not todo:
        return "No open action items yet."
    return "Open action items:\n" + "\n".join(f"- {format_item(i)}" for i in todo)


def split_translate(arg: str) -> tuple[str, str]:
    """``"hi see you"`` -> ("hi", "see you"); ``"hi"`` -> ("hi", "")."""
    parts = arg.split(None, 1)
    if not parts:
        return "", ""
    return parts[0].strip(",:"), (parts[1].strip() if len(parts) > 1 else "")

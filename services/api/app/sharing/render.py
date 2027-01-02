"""One ``ShareContent``, drawn for each place it can go: Markdown, a web page fragment (pasted into a
Google Doc), a Slack message and Notion blocks. Meeting text is untrusted: Slack's control characters
are escaped so nothing said in a call can ping a channel, and the HTML is escaped."""
from __future__ import annotations

import html
import re
from typing import Any

from .content import FOOTER, ShareContent, format_item

SLACK_TEXT_MAX = 2900      # a section block takes 3000 characters
SLACK_BLOCKS_MAX = 48      # a message takes 50 blocks
NOTION_TEXT_MAX = 2000     # one rich text object
CUT_NOTE = "The rest is in Lumi."


# ------------------------------------------------------------------ Markdown
def sections(c: ShareContent) -> list[tuple[str, list[str], str]]:
    """``(heading, lines, kind)`` in reading order; kind is ``text``, ``bullets``, ``todos`` or ``markdown``."""
    out: list[tuple[str, list[str], str]] = []
    if c.overview:
        out.append(("Summary", [c.overview], "text"))
    if c.key_points:
        out.append(("Key points", c.key_points, "bullets"))
    if c.decisions:
        out.append(("Decisions", c.decisions, "bullets"))
    if c.action_items:
        out.append(("Action items", [format_item(i) for i in c.action_items], "todos"))
    if c.questions:
        out.append(("Open questions", c.questions, "bullets"))
    if c.notes:
        out.append(("Notes", [c.notes], "markdown"))
    for title, body in c.docs:
        out.append((title, [body], "markdown"))
    if c.transcript:
        out.append(("Transcript", [f"{who}: {text}" for who, text in c.transcript], "lines"))
    return out


def to_markdown(c: ShareContent) -> str:
    out = [f"# {c.title}"]
    if c.date:
        out += ["", c.date]
    for heading, lines, kind in sections(c):
        out += ["", f"## {heading}", ""]
        if kind == "bullets":
            out += [f"- {x}" for x in lines]
        elif kind == "todos":
            out += [f"- [ ] {x}" for x in lines]
        elif kind == "markdown":
            # keep the notes' own headings below this section's
            out += [("##" + ln) if ln.startswith("#") else ln for ln in lines[0].splitlines()]
        elif kind == "lines":
            out += [f"{x}  " for x in lines]
        else:
            out += lines
    if c.is_empty():
        out += ["", "(Nothing was noted in this meeting.)"]
    out += ["", f"_{FOOTER}_"]
    return "\n".join(out).strip() + "\n"


# ------------------------------------------------------------------ HTML (pasted into Google Docs)
_BOLD = re.compile(r"\*\*(.+?)\*\*")


def _inline(text: str) -> str:
    return _BOLD.sub(r"<strong>\1</strong>", html.escape(text, quote=False))


def _md_block_html(md: str) -> list[str]:
    out: list[str] = []
    bullets: list[str] = []

    def flush() -> None:
        if bullets:
            out.append("<ul>" + "".join(f"<li>{b}</li>" for b in bullets) + "</ul>")
            bullets.clear()
    for line in md.splitlines():
        s = line.strip()
        if s.startswith(("- ", "* ")):
            item = s[2:]
            if item.startswith(("[ ] ", "[x] ")):
                item = ("☐ " if item[1] == " " else "☑ ") + item[4:]
            bullets.append(_inline(item))
            continue
        flush()
        if not s:
            continue
        if s.startswith("#"):
            out.append(f"<h3>{_inline(s.lstrip('#').strip())}</h3>")
        else:
            out.append(f"<p>{_inline(s)}</p>")
    flush()
    return out


def to_html(c: ShareContent) -> str:
    out = [f"<h1>{html.escape(c.title)}</h1>"]
    if c.date:
        out.append(f"<p>{html.escape(c.date)}</p>")
    for heading, lines, kind in sections(c):
        out.append(f"<h2>{html.escape(heading)}</h2>")
        if kind in ("bullets", "todos"):
            mark = "☐ " if kind == "todos" else ""
            out.append("<ul>" + "".join(f"<li>{mark}{_inline(x)}</li>" for x in lines) + "</ul>")
        elif kind == "markdown":
            out += _md_block_html(lines[0])
        else:
            out += [f"<p>{_inline(x)}</p>" for x in lines]
    out.append(f"<p><em>{html.escape(FOOTER)}</em></p>")
    return "\n".join(out)


# ------------------------------------------------------------------ Slack
def slack_escape(text: str) -> str:
    """Slack's three control characters; ``<!channel>`` or ``<@U123>`` in a note stays plain text."""
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _chunks(text: str, size: int) -> list[str]:
    """Split at line boundaries (a line longer than ``size`` is cut at a word, then hard)."""
    out: list[str] = []
    cur = ""
    for line in text.split("\n"):
        while len(line) > size:
            cut = line.rfind(" ", 0, size)
            cut = cut if cut > size // 2 else size
            if cur:
                out.append(cur)
                cur = ""
            out.append(line[:cut])
            line = line[cut:].lstrip()
        if cur and len(cur) + 1 + len(line) > size:
            out.append(cur)
            cur = line
        else:
            cur = f"{cur}\n{line}" if cur else line
    if cur:
        out.append(cur)
    return out


def _slack_md_lines(md: str) -> str:
    lines = []
    for ln in md.splitlines():
        s = slack_escape(ln.rstrip())
        if s.lstrip().startswith("#"):
            lines.append(f"*{s.lstrip('#').strip()}*")
        elif s.lstrip().startswith(("- ", "* ")):
            lines.append("• " + s.lstrip()[2:])
        else:
            lines.append(_BOLD.sub(r"*\1*", s))
    return "\n".join(lines)


def to_slack(c: ShareContent) -> dict[str, Any]:
    """An incoming-webhook payload: a header, one section per part, the footer; within Slack's limits."""
    title = slack_escape(c.title)
    blocks: list[dict[str, Any]] = [{"type": "header", "text": {"type": "plain_text", "text": c.title[:150], "emoji": False}}]
    if c.date:
        blocks.append({"type": "context", "elements": [{"type": "mrkdwn", "text": slack_escape(c.date)}]})
    for heading, lines, kind in sections(c):
        if kind == "bullets":
            body = "\n".join(f"• {slack_escape(x)}" for x in lines)
        elif kind == "todos":
            body = "\n".join(f"☐ {slack_escape(x)}" for x in lines)
        elif kind == "markdown":
            body = _slack_md_lines(lines[0])
        else:
            body = "\n".join(slack_escape(x) for x in lines)
        for part in _chunks(f"*{slack_escape(heading)}*\n{body}", SLACK_TEXT_MAX):
            blocks.append({"type": "section", "text": {"type": "mrkdwn", "text": part}})
    if c.is_empty():
        blocks.append({"type": "section", "text": {"type": "mrkdwn", "text": "Nothing was noted in this meeting."}})
    if len(blocks) > SLACK_BLOCKS_MAX:
        blocks = blocks[:SLACK_BLOCKS_MAX - 1] + [{"type": "section", "text": {"type": "mrkdwn", "text": f"_{CUT_NOTE}_"}}]
    blocks.append({"type": "context", "elements": [{"type": "mrkdwn", "text": slack_escape(FOOTER)}]})
    return {"text": f"Meeting notes: {title}" + (f" ({slack_escape(c.date)})" if c.date else ""), "blocks": blocks}


# ------------------------------------------------------------------ Notion
def _rich(text: str) -> list[dict[str, Any]]:
    parts = _chunks(text, NOTION_TEXT_MAX) or [""]
    return [{"type": "text", "text": {"content": p}} for p in parts[:100]]


def _nb(kind: str, text: str, **extra: Any) -> dict[str, Any]:
    return {"object": "block", "type": kind, kind: {"rich_text": _rich(text), **extra}}


def _notion_md(md: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for line in md.splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith("#"):
            out.append(_nb("heading_3", s.lstrip("#").strip()))
        elif s.startswith(("- [ ] ", "- [x] ")):
            out.append(_nb("to_do", s[6:], checked=s[3] == "x"))
        elif s.startswith(("- ", "* ")):
            out.append(_nb("bulleted_list_item", s[2:]))
        else:
            out.append(_nb("paragraph", s))
    return out


def to_notion_blocks(c: ShareContent) -> list[dict[str, Any]]:
    """The page body (the title is the page's own). Notion takes 100 blocks per request; the caller
    sends the rest in batches."""
    blocks: list[dict[str, Any]] = []
    if c.date:
        blocks.append(_nb("paragraph", c.date))
    for heading, lines, kind in sections(c):
        blocks.append(_nb("heading_2", heading))
        if kind == "bullets":
            blocks += [_nb("bulleted_list_item", x) for x in lines]
        elif kind == "todos":
            blocks += [_nb("to_do", x, checked=False) for x in lines]
        elif kind == "markdown":
            blocks += _notion_md(lines[0])
        else:
            blocks += [_nb("paragraph", x) for x in lines]
    if c.is_empty():
        blocks.append(_nb("paragraph", "Nothing was noted in this meeting."))
    blocks.append(_nb("paragraph", FOOTER))
    return blocks


# ------------------------------------------------------------------ task tools
def task_title(item: dict[str, str]) -> str:
    return item["text"][:250]


def task_description(item: dict[str, str], c: ShareContent) -> str:
    lines = [f"From the meeting \"{c.title}\"" + (f" on {c.date}" if c.date else "") + "."]
    if item.get("owner"):
        lines.append(f"Owner named in the meeting: {item['owner']}.")
    if item.get("due"):
        lines.append(f"Due, as said in the meeting: {item['due']}.")
    lines += ["", "Added with Lumi, an AI meeting assistant."]
    return "\n".join(lines)


_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def iso_due(item: dict[str, str]) -> str | None:
    """A due date the task tools can take as a date: only an ISO ``YYYY-MM-DD``, never a guess from words."""
    due = (item.get("due") or "").strip()
    return due if _ISO_DATE.match(due) else None

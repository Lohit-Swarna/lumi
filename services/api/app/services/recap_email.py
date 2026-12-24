"""Recap email (``GET /api/meetings/{id}/recap-email``, interfaces.md v4).

Lumi never sends mail. It prepares the recipients (the calendar attendees' emails, nothing invented),
a subject and a plain-text body (summary, decisions, action items; the live notes when there is no
summary yet) and three compose links that open the user's own mail with everything filled in:

* Gmail:   ``https://mail.google.com/mail/?view=cm&fs=1&to=&su=&body=``
* Outlook: ``https://outlook.office.com/mail/deeplink/compose?to=&subject=&body=``
* ``mailto:``

Every value is URL-encoded. Browsers and mail apps cut long links, so each link's body is shortened
at a line boundary until the whole link fits its budget, ending with a note that the full recap is in
Lumi; the ``body`` field itself is never shortened.
"""
from __future__ import annotations

import re
from typing import Any, Iterable
from urllib.parse import quote

from ..agent.action_items import format_item, open_items
from ..db import Meeting, as_utc

GMAIL = "https://mail.google.com/mail/?view=cm&fs=1"
OUTLOOK = "https://outlook.office.com/mail/deeplink/compose"
URL_BUDGET = {"gmail": 7000, "outlook": 7000, "mailto": 1900}
CUT_NOTE = "\n\n[…] The full recap is in Lumi."
_EMAIL = re.compile(r"^[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,63}$")


def clean_emails(values: Iterable[str], exclude: Iterable[str] = ()) -> list[str]:
    skip = {e.strip().lower() for e in exclude if e}
    out: list[str] = []
    for v in values or []:
        e = str(v or "").strip()
        if e.lower().startswith("mailto:"):
            e = e[7:]
        e = e.strip("<> ").lower()
        if _EMAIL.match(e) and e not in skip and e not in out:
            out.append(e)
    return out


def subject_for(m: Meeting) -> str:
    when = as_utc(m.started_at or m.created_at)
    title = (m.summary or {}).get("title") if isinstance(m.summary, dict) else ""
    name = (m.title or "").strip() or str(title or "").strip() or "Meeting"
    return f"Recap: {name}" + (f" ({when:%b} {when.day}, {when.year})" if when else "")


def body_for(m: Meeting, owner_name: str = "") -> str:
    s: dict[str, Any] = m.summary if isinstance(m.summary, dict) else {}
    parts: list[str] = ["Hi all,", "", "Here's a recap of our meeting."]
    overview = str(s.get("overview") or "").strip()
    notes = (m.running_summary or "").strip()
    if overview:
        parts += ["", "Summary", overview]
    key_points = [str(x) for x in (s.get("key_points") or []) if str(x).strip()]
    if key_points:
        parts += ["", "Key points"] + [f"- {x}" for x in key_points]
    if not overview and notes:
        parts += ["", "Notes", notes]
    decisions = [str(x) for x in (s.get("decisions") or []) if str(x).strip()]
    if decisions:
        parts += ["", "Decisions"] + [f"- {x}" for x in decisions]
    items = open_items(list(m.action_items or []))
    if not items and not m.action_items:  # an older meeting: the summary's list
        items = [{"text": a.get("task", ""), "owner": a.get("owner", ""), "due": a.get("due", "")}
                 for a in (s.get("action_items") or []) if isinstance(a, dict) and a.get("task")]
    if items:
        parts += ["", "Action items"] + [f"- {format_item(i)}" for i in items]
    questions = [str(x) for x in (s.get("open_questions") or []) if str(x).strip()]
    if questions:
        parts += ["", "Open questions"] + [f"- {x}" for x in questions]
    if len(parts) == 3:
        parts += ["", "(Nothing was noted in this meeting.)"]
    parts += ["", "Thanks," + (f"\n{owner_name}" if owner_name else ""), "",
              "Notes taken with Lumi, an AI assistant. No audio was recorded."]
    return "\n".join(parts)


def _link(kind: str, to: list[str], subject: str, body: str) -> str:
    q = lambda v: quote(v, safe="")  # noqa: E731
    if kind == "gmail":
        return f"{GMAIL}&to={q(','.join(to))}&su={q(subject)}&body={q(body)}"
    if kind == "outlook":
        return f"{OUTLOOK}?to={q(','.join(to))}&subject={q(subject)}&body={q(body)}"
    # mailto: addresses in the path (commas are allowed there), the rest as query
    return f"mailto:{','.join(quote(t, safe='@') for t in to)}?subject={q(subject)}&body={q(body)}"


def fitted_link(kind: str, to: list[str], subject: str, body: str, budget: int | None = None) -> str:
    """The compose link with the body shortened (at a line, else a word) until the link fits ``budget``."""
    budget = budget or URL_BUDGET[kind]
    url = _link(kind, to, subject, body)
    if len(url) <= budget:
        return url
    lines = body.split("\n")
    lo, hi = 0, len(lines)
    best = _link(kind, to, subject, CUT_NOTE.strip())
    while lo < hi:  # the most whole lines that fit
        mid = (lo + hi + 1) // 2
        candidate = _link(kind, to, subject, "\n".join(lines[:mid]).rstrip() + CUT_NOTE)
        if len(candidate) <= budget:
            best, lo = candidate, mid
        else:
            hi = mid - 1
    if lo == 0 and lines:  # not even the first line fits: cut it at a word
        words = lines[0].split(" ")
        for n in range(len(words), 0, -1):
            candidate = _link(kind, to, subject, " ".join(words[:n]) + CUT_NOTE)
            if len(candidate) <= budget:
                return candidate
    return best


def recap_email(m: Meeting, attendees: Iterable[str], *, owner_email: str = "", owner_name: str = "") -> dict[str, Any]:
    to = clean_emails(attendees, exclude=[owner_email])
    subject = subject_for(m)
    body = body_for(m, owner_name)
    return {"to": to, "subject": subject, "body": body,
            "compose": {k: fitted_link(k, to, subject, body) for k in ("gmail", "outlook", "mailto")}}

"""Outside guests (interfaces.md v3, "Guests").

A participant is a guest when Lumi has a team list (``guests.team_names``) and the name does not match
it; a calendar attendee is a guest when ``guests.team_domains`` is set and the email's domain is not one
of them. With no team list nobody counts as a guest. Names match case-insensitively, on the full name or
on the first and last word (so "Priya R. Shah" matches "Priya Shah"); "(Host)", "(You)" and similar
suffixes are ignored.
"""
from __future__ import annotations

import re
from typing import Iterable

_PAREN = re.compile(r"\s*[(\[][^)\]]*[)\]]")


def _norm(name: str) -> list[str]:
    name = _PAREN.sub(" ", name or "")
    return re.findall(r"[^\W\d_]+(?:['-][^\W\d_]+)*", name.lower())


def matches_team(name: str, team_names: Iterable[str]) -> bool:
    words = _norm(name)
    if not words:
        return True  # nothing to compare: never call an empty name a guest
    for team in team_names:
        tw = _norm(team)
        if not tw:
            continue
        if words == tw:
            return True
        if len(words) >= 2 and len(tw) >= 2 and words[0] == tw[0] and words[-1] == tw[-1]:
            return True
    return False


def guest_names(participants: Iterable[str], team_names: list[str], bot_name: str = "") -> list[str]:
    """Participants that are not on the team list (empty when there is no team list)."""
    if not team_names:
        return []
    bot = _norm(bot_name)
    out: list[str] = []
    for p in participants:
        words = _norm(p)
        if bot and words[: len(bot)] == bot:
            continue  # Lumi itself
        if words and words[0] in ("you", "me") and len(words) == 1:
            continue  # the user's own tile in some apps
        if not matches_team(p, team_names) and p not in out:
            out.append(p)
    return out


def email_domain(email: str) -> str:
    e = (email or "").strip().lower()
    if e.startswith("mailto:"):
        e = e[7:]
    return e.rsplit("@", 1)[1] if "@" in e else ""


def guest_emails(attendees: Iterable[str], team_domains: list[str]) -> list[str]:
    """Calendar attendees whose email domain is not a team domain (empty when no team domain is set)."""
    if not team_domains:
        return []
    domains = {d.lower() for d in team_domains}
    out: list[str] = []
    for a in attendees:
        d = email_domain(a)
        if d and d not in domains and not any(d.endswith("." + t) for t in domains) and a not in out:
            out.append(a)
    return out

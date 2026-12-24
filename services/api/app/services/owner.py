"""Who the owner is (interfaces.md v4, "In-meeting intelligence" → Owner) and whether a request is theirs.

The owner is the account signed in to the desktop app (``PUT /api/account``, kept by the accounts
workstream in :mod:`app.account`). This module only *reads* it, through :func:`current_owner`, which
tolerates every shape the account service may take (an object with ``current()``/``get()``/``account``,
a dict, or nothing at all) and returns ``None`` when nobody is signed in: then sessions keep the v3
behaviour (nobody is told apart).

A request is the owner's when it comes from the owner's own apps (dashboard, desktop, extension), from
a chat sender whose display name matches the owner's (case-insensitive; "You", as meeting apps label the
user's own messages, counts too), or by voice when the attributed speaker matches (local listening labels
the user's microphone "You").
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

OWNER_APP_CHANNELS = ("dashboard", "desktop", "extension")
_SELF_LABELS = {"you", "me", "(you)"}


@dataclass(frozen=True)
class Owner:
    name: str
    email: str = ""

    @property
    def first_name(self) -> str:
        return (self.name.split() or [""])[0]


def _field(obj: Any, key: str) -> str:
    if obj is None:
        return ""
    v = obj.get(key) if isinstance(obj, dict) else getattr(obj, key, None)
    return str(v).strip() if isinstance(v, str) else ""


def _account_of(svc: Any) -> Any:
    """The signed-in account (dict or object) from whatever the account service exposes, else None."""
    src = getattr(svc, "account", None)
    if src is None:
        src = getattr(svc, "accounts", None)
    if src is None:
        return None
    for attr in ("current", "get", "active"):
        fn = getattr(src, attr, None)
        if callable(fn):
            try:
                got = fn()
            except TypeError:
                continue
            except Exception:  # noqa: BLE001 - an account read must never break a meeting
                return None
            if isinstance(got, dict) and "account" in got and not _field(got, "name") and not _field(got, "email"):
                got = got.get("account")
            return got
    inner = getattr(src, "account", None)
    if inner is not None and not callable(inner):
        return inner
    return src if (_field(src, "name") or _field(src, "email")) else None


def current_owner(svc: Any) -> Owner | None:
    """The signed-in owner, or None (no account: v3 behaviour)."""
    acc = _account_of(svc)
    if acc is None:
        return None
    name = _field(acc, "name") or _field(acc, "display_name")
    email = _field(acc, "email").lower()
    if not name and email:
        name = email.split("@", 1)[0]
    return Owner(name=name, email=email) if (name or email) else None


def _norm(name: str) -> str:
    name = re.sub(r"\s*[(\[][^)\]]*[)\]]", " ", name or "")  # "Priya Shah (Host)" -> "Priya Shah"
    return " ".join(name.lower().split())


def name_matches_owner(name: str, owner: Owner | None) -> bool:
    """A chat sender or attributed speaker is the owner (case-insensitive display name, or the app's
    own label for the user: "You")."""
    if owner is None or not name:
        return False
    raw = " ".join((name or "").lower().split())
    if raw in _SELF_LABELS or raw.endswith("(you)"):
        return True
    n = _norm(name)
    if not n:
        return False
    if owner.name and n == _norm(owner.name):
        return True
    return bool(owner.email) and n == owner.email.lower()


def is_owner_request(asker: str, channel: str, owner: Owner | None) -> bool:
    if channel in OWNER_APP_CHANNELS:
        return True
    return name_matches_owner(asker, owner)

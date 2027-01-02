"""Scrub text that goes into a crash report.

Crash reports only ever hold code locations, error types and basic facts about the computer, but
file paths and (desktop) panic messages can still carry personal details. This removes:

- the home folder and the user name (``/home/asha/...`` -> ``~/...``),
- email addresses, web links, IP addresses,
- tokens and keys (long runs of hex or base64-like characters, ``key=value`` secrets, bearer headers).

It is deliberately greedy: a report that loses a detail is fine, one that leaks a detail is not.
"""
from __future__ import annotations

import getpass
import os
import re
from pathlib import Path

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_URL = re.compile(r"\b(?:https?|wss?|ftp|file)://[^\s'\"<>)\]]+", re.I)
_IPV4 = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b")
_KV_SECRET = re.compile(r"(?i)\b(token|access_token|refresh_token|api[_-]?key|secret|password|passwd|pwd|auth|code)"
                        r"(\s*[=:]\s*)[^\s&,;'\"]+")
_BEARER = re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]+")
_LONG_TOKEN = re.compile(r"[A-Za-z0-9_\-+/=]{24,}")
_LONG_HEX = re.compile(r"\b[0-9a-fA-F]{20,}\b")
_WIN_USER = re.compile(r"(?i)([A-Z]:\\+Users\\+)[^\\/\s]+")
_MAC_USER = re.compile(r"(/Users/)[^/\s]+")
_LINUX_USER = re.compile(r"(/home/)[^/\s]+")


def _user_names() -> list[str]:
    names: set[str] = set()
    for key in ("USER", "USERNAME", "LOGNAME"):
        v = os.environ.get(key, "")
        if v:
            names.add(v)
    try:
        names.add(getpass.getuser())
    except Exception:  # noqa: BLE001
        pass
    # very short names ("a", "me") would shred the report
    return sorted((n for n in names if len(n) >= 3), key=len, reverse=True)


def _homes() -> list[str]:
    out: set[str] = set()
    for p in (os.environ.get("HOME", ""), os.environ.get("USERPROFILE", ""), str(Path.home())):
        if p and len(p) > 3:
            out.add(p.rstrip("/\\"))
    return sorted(out, key=len, reverse=True)


def _token(m: re.Match[str]) -> str:
    """Long runs that look like keys (several digits mixed in) go; long code names like
    ``_handle_disconnect_after_rejoin`` or ``site-packages/uvicorn/protocols`` stay."""
    s = m.group(0)
    digits = sum(c.isdigit() for c in s)
    return "<id>" if digits >= 3 and any(c.isalpha() for c in s) else s


def scrub(text: str, *, homes: list[str] | None = None, users: list[str] | None = None) -> str:
    """Remove personal details from ``text``. ``homes``/``users`` are for tests."""
    if not text:
        return ""
    for h in homes if homes is not None else _homes():
        text = text.replace(h, "~")
    text = _WIN_USER.sub(r"\1<user>", text)
    text = _MAC_USER.sub(r"\1<user>", text)
    text = _LINUX_USER.sub(r"\1<user>", text)
    text = _URL.sub("<link>", text)
    text = _EMAIL.sub("<email>", text)
    text = _BEARER.sub(r"\1<secret>", text)
    text = _KV_SECRET.sub(r"\1\2<secret>", text)
    text = _IPV4.sub("<address>", text)
    text = _LONG_HEX.sub("<id>", text)
    text = _LONG_TOKEN.sub(_token, text)
    for u in users if users is not None else _user_names():
        text = re.sub(rf"(?i)(?<![\w]){re.escape(u)}(?![\w])", "<user>", text)
    return text


_SITE = re.compile(r".*?[\\/](?:site-packages|dist-packages)[\\/]")


def short_path(path: str) -> str:
    """A code location without the folders above it: ``.../site-packages/httpx/_client.py`` -> ``httpx/_client.py``,
    ``.../services/api/app/main.py`` -> ``app/main.py``. Anything else keeps only its file name."""
    p = path.replace("\\", "/")
    if "site-packages/" in p or "dist-packages/" in p:
        return _SITE.sub("", p)
    if "/app/" in p or p.startswith("app/"):
        return "app/" + p.split("/app/", 1)[-1] if "/app/" in p else p
    if p.startswith("<"):
        return p  # "<frozen importlib._bootstrap>", "<string>"
    return p.rsplit("/", 1)[-1]

"""Google Meet driver (browser automation of meet.google.com, joining as a guest named "Lumi").

The bot forces the English UI (``hl=en``); selectors and text cues, with other languages as fallbacks,
live in ``selectors/google_meet.json``. The shared flow is in browser.py.
"""
from __future__ import annotations

import re
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from .browser import BrowserMeetingBot


class GoogleMeetBot(BrowserMeetingBot):
    platform = "google_meet"
    selector_platform = "google_meet"

    def meeting_url(self) -> str:
        parsed = urlparse(self.url)
        query = dict(parse_qsl(parsed.query))
        query.setdefault("hl", "en")
        return urlunparse(parsed._replace(query=urlencode(query)))


def normalize_meet_url(url: str) -> str:
    url = url.strip()
    if re.fullmatch(r"[a-z]{3}-[a-z]{4}-[a-z]{3}", url):
        return f"https://meet.google.com/{url}"
    if url.startswith("meet.google.com"):
        return "https://" + url
    return url

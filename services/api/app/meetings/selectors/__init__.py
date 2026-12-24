"""Versioned selectors for the meeting web clients, one JSON file per platform.

Each file has ``version`` and ``checked`` (the date the selectors were last compared with the real site),
``elements`` (lists of Playwright selectors tried in order, aria/role/data-tid first), CSS-only
``chat``/``participants``/``speaker``/``screen_share`` configs that run inside the page, multi-language
``texts`` cues, and ``self_check`` groups verified after every join.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

DIR = Path(__file__).parent
PLATFORM_FILES = {"google_meet": "google_meet", "teams": "teams", "zoom": "zoom",
                  "mock_meet": "google_meet", "mock_teams": "teams", "mock_zoom": "zoom"}
REQUIRED_KEYS = ("platform", "version", "checked", "elements", "chat", "participants", "speaker", "screen_share",
                 "texts", "self_check")
SELF_CHECK_GROUPS = ("chat", "leave", "participants", "speaker")


@dataclass(frozen=True)
class SelectorSet:
    platform: str
    version: str
    checked: str
    elements: dict[str, list[str]]
    chat: dict[str, Any]
    participants: dict[str, Any]
    speaker: dict[str, Any]
    screen_share: dict[str, Any]
    texts: dict[str, list[str]]
    self_check: dict[str, list[str]]
    raw: dict[str, Any] = field(repr=False, default_factory=dict)

    def el(self, name: str) -> list[str]:
        return list(self.elements.get(name, []))

    def text(self, name: str) -> list[str]:
        return list(self.texts.get(name, []))

    def chat_js(self) -> dict[str, str]:
        """The config js/inject.js scanChat expects."""
        return {"message": self.chat.get("message", ""), "sender": self.chat.get("sender", ""),
                "body": self.chat.get("body", ""), "senderAttr": self.chat.get("sender_attr", "")}


def validate(data: dict[str, Any]) -> None:
    missing = [k for k in REQUIRED_KEYS if k not in data]
    if missing:
        raise ValueError(f"selector file for {data.get('platform')!r} lacks {missing}")
    for group in SELF_CHECK_GROUPS:
        keys = data["self_check"].get(group)
        if not keys:
            raise ValueError(f"self_check group {group!r} missing")
        for k in keys:
            if k not in data["elements"]:
                raise ValueError(f"self_check {group!r} names unknown element {k!r}")
    for name, sels in data["elements"].items():
        if not isinstance(sels, list) or not all(isinstance(s, str) and s for s in sels):
            raise ValueError(f"element {name!r} must be a list of selectors")


def load_selectors(platform: str) -> SelectorSet:
    """The selector set for a platform (the mock rooms share the real platform's file)."""
    return _load(PLATFORM_FILES.get(platform, platform))


@lru_cache(maxsize=None)
def _load(name: str) -> SelectorSet:
    path = DIR / f"{name}.json"
    if not path.is_file():
        raise ValueError(f"no selectors for platform {name!r}")
    data = json.loads(path.read_text(encoding="utf-8"))
    validate(data)
    return SelectorSet(platform=data["platform"], version=str(data["version"]), checked=str(data["checked"]),
                       elements=data["elements"], chat=data["chat"], participants=data["participants"],
                       speaker=data["speaker"], screen_share=data["screen_share"], texts=data["texts"],
                       self_check=data["self_check"], raw=data)


__all__ = ["SelectorSet", "load_selectors", "validate", "SELF_CHECK_GROUPS"]

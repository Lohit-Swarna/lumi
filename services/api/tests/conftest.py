from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import httpx
import pytest

from app.config import Settings
from app.db import Database
from app.llm.fake import FakeLLM
from app.search.reader import PageReader
from app.search.searxng import SearxngClient
from app.services.container import Services
from app.services.events import EventBus
from app.speech.stt import FakeSTT
from app.speech.tts import FakeTTS

SEARX_JSON = {
    "results": [
        {"url": "https://example.org/paris", "title": "Paris - Example Encyclopedia",
         "content": "Paris is the capital and most populous city of France.", "engine": "wikipedia"},
        {"url": "https://example.com/france", "title": "France facts", "content": "France is a country in Western Europe.",
         "engine": "duckduckgo"},
        {"url": "ftp://bad.example/skip", "title": "bad", "content": ""},
    ],
    "answers": [],
    "infoboxes": [],
}
PAGE_HTML = """<html><head><title>Paris</title></head><body><nav>menu menu menu</nav>
<article><h1>Paris</h1><p>Paris is the capital and most populous city of France, with an estimated population of
2.1 million residents in 2024.</p><p>The city is a major European centre of finance, diplomacy, commerce and culture.</p>
</article><footer>cookie banner and footer links that should be dropped from the text</footer></body></html>"""


def searx_transport(calls: list | None = None) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        if request.url.path == "/search":
            return httpx.Response(200, json=SEARX_JSON)
        return httpx.Response(200, text="ok")
    return httpx.MockTransport(handler)


def page_transport() -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=PAGE_HTML, headers={"content-type": "text/html; charset=utf-8"})
    return httpx.MockTransport(handler)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path, llm_backend="fake", stt_backend="fake", tts_backend="fake",
                    searxng_url="http://searx.test", browser_profile_dir=tmp_path / "profiles",
                    browser_executable=os.environ.get("MA_BROWSER_EXECUTABLE", ""), followup_window_s=5.0,
                    summary_refresh_segments=1000)


@pytest.fixture
def services(settings: Settings) -> Services:
    return Services(
        settings=settings,
        db=Database(settings.resolved_database_url),
        bus=EventBus(),
        llm=FakeLLM(),
        search=SearxngClient("http://searx.test", transport=searx_transport()),
        reader=PageReader(transport=page_transport(), allow_private=True),
        stt=FakeSTT(),
        tts=FakeTTS(),
    )


def chromium_path() -> str | None:
    env = os.environ.get("MA_BROWSER_EXECUTABLE")
    if env and Path(env).exists():
        return env
    try:
        from playwright._impl._driver import compute_driver_executable  # noqa: F401
        base = Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH", Path.home() / ".cache" / "ms-playwright"))
        if any(base.glob("chromium*")):
            return ""
    except Exception:  # noqa: BLE001
        pass
    return shutil.which("chromium") or None


__all__ = ["SEARX_JSON", "PAGE_HTML", "searx_transport", "page_transport", "chromium_path", "json"]

"""Playwright-driven meeting bot shared by the Google Meet and Teams drivers.

The browser joins as a guest (or as a signed-in dedicated account when a profile exists),
with a synthetic microphone/camera provided by js/inject.js.
"""
from __future__ import annotations

import asyncio
import base64
import inspect
import json
import logging
import time
from abc import abstractmethod
from pathlib import Path
from typing import Any

import numpy as np

from ..speech.audio import pcm16_to_float
from .base import BotCallbacks, JoinError, MeetingBot

log = logging.getLogger(__name__)
INJECT_JS = (Path(__file__).parent / "js" / "inject.js").read_text()

CHROMIUM_ARGS = [
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
    "--disable-blink-features=AutomationControlled",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-features=TranslateUI,MediaRouter",
    "--window-size=1280,800",
    "--lang=en-US",
]


async def _maybe_await(value: Any) -> None:
    if inspect.isawaitable(value):
        await value


class BrowserMeetingBot(MeetingBot):
    #: CSS selectors used by js scanChat: message, sender, body, senderAttr
    chat_selectors: dict[str, str] = {}

    def __init__(self, url: str, bot_name: str, callbacks: BotCallbacks, *, headless: bool = True,
                 executable_path: str = "", profile_dir: Path | None = None, join_timeout_s: int = 300,
                 leave_when_alone_s: int = 120, max_minutes: int = 240):
        self.url = url
        self.bot_name = bot_name
        self.cb = callbacks
        self.headless = headless
        self.executable_path = executable_path
        self.profile_dir = profile_dir
        self.join_timeout_s = join_timeout_s
        self.leave_when_alone_s = leave_when_alone_s
        self.max_minutes = max_minutes
        self._pw = None
        self._browser = None
        self._context = None
        self.page = None
        self._ended = asyncio.Event()
        self._end_reason = ""
        self._monitor_task: asyncio.Task | None = None
        self._sent_recently: list[str] = []
        self._chat_lock = asyncio.Lock()
        self._joined_at = 0.0
        self.audio_chunks = 0

    # ------------------------------------------------------------ platform hooks
    @abstractmethod
    def meeting_url(self) -> str: ...

    @abstractmethod
    async def join(self) -> None:
        """Drive the pre-join screen and wait for admission. Raise JoinError on failure."""

    @abstractmethod
    async def in_call(self) -> bool: ...

    @abstractmethod
    async def end_reason(self) -> str | None:
        """Return a reason string if the meeting is over for us, else None."""

    @abstractmethod
    async def _type_chat(self, text: str) -> bool: ...

    async def participant_count(self) -> int | None:
        return None

    _gone_since: float | None = None
    GONE_GRACE_S = 10.0

    def _leave_button_gone(self, in_call: bool) -> str | None:
        """The call controls can vanish briefly (layout changes, overlays); only a lasting absence ends it."""
        if in_call:
            self._gone_since = None
            return None
        now = time.monotonic()
        self._gone_since = self._gone_since or now
        return "The call is no longer active" if now - self._gone_since >= self.GONE_GRACE_S else None

    async def dismiss_popups(self) -> None:
        return None

    async def _click_leave(self) -> None:
        return None

    # ------------------------------------------------------------ lifecycle
    async def _status(self, status: str, detail: str = "") -> None:
        await _maybe_await(self.cb.on_status(status, detail))

    async def _launch(self) -> None:
        from playwright.async_api import async_playwright

        self._pw = await async_playwright().start()
        launch_kw: dict[str, Any] = {"headless": self.headless, "args": CHROMIUM_ARGS,
                                     "ignore_default_args": ["--mute-audio", "--enable-automation"]}
        if self.executable_path:
            launch_kw["executable_path"] = self.executable_path
        ctx_kw: dict[str, Any] = {"viewport": {"width": 1280, "height": 800}, "locale": "en-US",
                                  "permissions": ["microphone", "camera", "notifications"]}
        if self.profile_dir and self.profile_dir.exists() and any(self.profile_dir.iterdir()):
            # a signed-in dedicated account (see `python -m app.tools.login`)
            self._context = await self._pw.chromium.launch_persistent_context(str(self.profile_dir), **launch_kw, **ctx_kw)
        else:
            self._browser = await self._pw.chromium.launch(**launch_kw)
            self._context = await self._browser.new_context(**ctx_kw)
        await self._context.add_init_script(f"window.__maConfig = {json.dumps({'botName': self.bot_name})};\n{INJECT_JS}")
        await self._context.expose_binding("__maAudio", self._on_audio_binding)
        self.page = self._context.pages[0] if self._context.pages else await self._context.new_page()

    async def _on_audio_binding(self, _source: Any, b64: str, _peak: float = 0.0) -> None:
        self.audio_chunks += 1
        audio = pcm16_to_float(base64.b64decode(b64))
        await _maybe_await(self.cb.on_audio(audio))

    async def start(self) -> None:
        await self._status("launching", "Starting browser")
        try:
            await self._launch()
            await self._status("joining", f"Opening {self.platform} meeting")
            await self.page.goto(self.meeting_url(), wait_until="domcontentloaded", timeout=60000)
            await self.join()
        except JoinError:
            await self.close()
            raise
        except Exception as e:  # noqa: BLE001
            await self.close()
            raise JoinError(f"could not open the meeting: {e}") from e
        self._joined_at = time.monotonic()
        await self.dismiss_popups()
        await self._prime_chat()
        await self._status("in_meeting", "Joined the call")
        self._monitor_task = asyncio.create_task(self._monitor(), name=f"monitor-{self.platform}")

    async def _prime_chat(self) -> None:
        """Mark chat history that existed before we joined as already seen."""
        if self.chat_selectors.get("message"):
            try:
                await self.page.evaluate("s => window.__ma.markChatSeen(s)", self.chat_selectors["message"])
            except Exception:  # noqa: BLE001
                pass

    async def _monitor(self) -> None:
        alone_since: float | None = None
        last_popup = 0.0
        while not self._ended.is_set():
            try:
                reason = await self.end_reason()
                if reason:
                    self._finish(reason)
                    break
                await self._poll_chat()
                now = time.monotonic()
                if now - last_popup > 10:
                    await self.dismiss_popups()
                    last_popup = now
                count = await self.participant_count()
                if count is not None and count <= 1:
                    alone_since = alone_since or now
                    if now - alone_since > self.leave_when_alone_s:
                        await self.leave()
                        self._finish("Everyone else left the meeting")
                        break
                else:
                    alone_since = None
                if now - self._joined_at > self.max_minutes * 60:
                    await self.leave()
                    self._finish("Reached the maximum meeting length")
                    break
            except Exception as e:  # noqa: BLE001
                if self.page is None or self.page.is_closed():
                    self._finish("Browser closed")
                    break
                log.debug("monitor tick failed: %s", e)
            await asyncio.sleep(1.0)

    def _finish(self, reason: str) -> None:
        if not self._ended.is_set():
            self._end_reason = reason
            self._ended.set()

    async def _poll_chat(self) -> None:
        if not self.chat_selectors.get("message"):
            return
        messages = await self.page.evaluate("s => window.__ma.scanChat(s)", self.chat_selectors)
        for m in messages:
            sender, text = m.get("sender", ""), m.get("text", "")
            if self._is_own(sender, text):
                continue
            await _maybe_await(self.cb.on_chat(sender, text))

    def _is_own(self, sender: str, text: str) -> bool:
        s = sender.strip().lower()
        if s in {"you", self.bot_name.lower(), f"{self.bot_name.lower()} (guest)"}:
            return True
        norm = " ".join(text.split())
        return any(norm and (norm == sent or norm.startswith(sent[:60])) for sent in self._sent_recently)

    async def wait_until_ended(self) -> str:
        await self._ended.wait()
        await self.close()
        return self._end_reason

    async def speak(self, wav: bytes) -> float:
        if self.page is None or self._ended.is_set():
            return 0.0
        return float(await self.page.evaluate("b => window.__ma.play(b)", base64.b64encode(wav).decode()))

    async def stop_speaking(self) -> None:
        if self.page is not None:
            await self.page.evaluate("() => window.__ma.stopSpeaking()")

    async def send_chat(self, text: str) -> bool:
        if self.page is None or self._ended.is_set():
            return False
        async with self._chat_lock:
            self._sent_recently = (self._sent_recently + [" ".join(text.split())])[-20:]
            try:
                return await self._type_chat(text)
            except Exception as e:  # noqa: BLE001
                log.warning("sending chat failed: %s", e)
                return False

    async def leave(self) -> None:
        try:
            await self._click_leave()
        except Exception:  # noqa: BLE001
            pass
        self._finish("Left the meeting")

    async def close(self) -> None:
        if self._monitor_task and not self._monitor_task.done() and self._monitor_task is not asyncio.current_task():
            self._monitor_task.cancel()
        for closer in (self._context, self._browser):
            if closer is not None:
                try:
                    await closer.close()
                except Exception:  # noqa: BLE001
                    pass
        if self._pw is not None:
            try:
                await self._pw.stop()
            except Exception:  # noqa: BLE001
                pass
        self._context = self._browser = self._pw = None

    async def diagnostics(self) -> dict:
        info: dict[str, Any] = {"audio_chunks": self.audio_chunks}
        if self.page is not None and not self.page.is_closed():
            try:
                info.update(await self.page.evaluate("() => window.__ma.state()"))
            except Exception as e:  # noqa: BLE001
                info["error"] = str(e)
        return info

    # ------------------------------------------------------------ helpers for drivers
    async def _first_visible(self, selectors: list[str], timeout_ms: int = 0):
        """Return the first locator among selectors that is visible (optionally waiting)."""
        deadline = time.monotonic() + timeout_ms / 1000
        while True:
            for sel in selectors:
                loc = self.page.locator(sel).first
                try:
                    if await loc.is_visible():
                        return loc
                except Exception:  # noqa: BLE001
                    continue
            if time.monotonic() >= deadline:
                return None
            await asyncio.sleep(0.25)

    async def _click_any(self, selectors: list[str], timeout_ms: int = 0) -> bool:
        loc = await self._first_visible(selectors, timeout_ms)
        if loc is None:
            return False
        try:
            await loc.click(timeout=3000)
            return True
        except Exception:  # noqa: BLE001
            return False

    async def _page_has_text(self, phrases: list[str]) -> str | None:
        try:
            body = await self.page.evaluate("() => document.body ? document.body.innerText : ''")
        except Exception:  # noqa: BLE001
            return None
        low = body.lower()
        for p in phrases:
            if p.lower() in low:
                return p
        return None


def audio_seconds(chunks: list[np.ndarray], rate: int = 16000) -> float:
    return sum(c.size for c in chunks) / rate

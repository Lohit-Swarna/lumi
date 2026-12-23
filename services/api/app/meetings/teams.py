"""Microsoft Teams driver (browser automation of the Teams web client, joining as a guest).

Experimental: the Teams web UI changes often and tenants can block anonymous join.
For a supported route see the README (Graph Cloud Communications calling bots).
"""
from __future__ import annotations

import asyncio
import time
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from .base import JoinError
from .browser import BrowserMeetingBot

CONTINUE_IN_BROWSER = [
    '[data-tid="joinOnWeb"]',
    'button:has-text("Continue on this browser")',
    'a:has-text("Continue on this browser")',
    'button:has-text("Join on the web instead")',
    'a:has-text("Join on the web instead")',
    'button:has-text("Use the web app instead")',
]
NAME_INPUT = [
    '[data-tid="prejoin-display-name-input"]',
    'input[placeholder="Type your name"]',
    'input[aria-label*="name" i]',
]
JOIN_BUTTONS = [
    '[data-tid="prejoin-join-button"]',
    'button:has-text("Join now")',
]
LEAVE_BUTTON = [
    '#hangup-button',
    '[data-tid="hangup-main-btn"]',
    'button[aria-label="Leave"]',
    'button[aria-label*="Leave" i]',
]
CHAT_TOGGLE = [
    '#chat-button',
    '[data-tid="chat-button"]',
    'button[aria-label="Chat"]',
    'button[aria-label*="Show conversation" i]',
]
CHAT_INPUT = [
    '[data-tid="ckeditor"][contenteditable="true"]',
    'div[role="textbox"][aria-label*="Type a message" i]',
    '[contenteditable="true"][aria-label*="message" i]',
]
POPUP_BUTTONS = [
    'button:has-text("Dismiss")',
    'button:has-text("Got it")',
    'button:has-text("Continue without audio or video")',
    'button:has-text("Not now")',
]
WAITING_TEXT = ["Someone in the meeting should let you in soon", "we'll let people know you're waiting",
                "Waiting for others to join", "lobby"]
DENIED_TEXT = {
    "Sorry, but you were denied access to the meeting": "The host denied the bot's request to join",
    "You've been denied": "The host denied the bot's request to join",
    "Your organization doesn't allow": "The organizer's tenant does not allow anonymous join",
    "We couldn't find this meeting": "Invalid meeting link",
    "This meeting has ended": "The meeting has already ended",
    "Nobody let you in": "Nobody admitted the bot in time",
    "sign in to join": "The meeting requires a signed-in account",
}
ENDED_TEXT = {
    "You've been removed from this meeting": "The bot was removed from the meeting",
    "The meeting has ended": "The meeting ended",
    "Your call ended": "The meeting ended",
    "You left the meeting": "Left the meeting",
    "Rejoin": "The meeting ended",
}


class TeamsBot(BrowserMeetingBot):
    platform = "teams"
    chat_selectors = {
        "message": '[data-tid="chat-pane-message"]',
        "sender": '[data-tid="message-author-name"]',
        "body": '[data-tid="chat-pane-message-body"], [id^="content-"]',
    }

    def meeting_url(self) -> str:
        parsed = urlparse(self.url)
        if "teams.microsoft.com" in parsed.netloc and "/l/meetup-join/" in parsed.path:
            # skip the "open the desktop app" launcher and go straight to the web client
            query = dict(parse_qsl(parsed.query))
            query.setdefault("anon", "true")
            query.setdefault("launchAgent", "join_launcher")
            query.setdefault("type", "meetup-join")
            query.setdefault("directDl", "true")
            query.setdefault("msLaunch", "false")
            query.setdefault("enableMobilePage", "true")
            query.setdefault("suppressPrompt", "true")
            return urlunparse(parsed._replace(query=urlencode(query)))
        return self.url

    async def dismiss_popups(self) -> None:
        for _ in range(3):
            if not await self._click_any(POPUP_BUTTONS):
                break
            await asyncio.sleep(0.3)

    async def join(self) -> None:
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            if reason := await self._denied():
                raise JoinError(reason)
            await self._click_any(CONTINUE_IN_BROWSER)
            await self.dismiss_popups()
            name = await self._first_visible(NAME_INPUT)
            if name is not None:
                await name.fill(self.bot_name)
                break
            if await self._first_visible(JOIN_BUTTONS):
                break
            await asyncio.sleep(1.0)
        else:
            raise JoinError("The Teams pre-join screen did not appear")
        await asyncio.sleep(0.5)
        if not await self._click_any(JOIN_BUTTONS, timeout_ms=15000):
            raise JoinError("Could not find the Teams 'Join now' button")
        await self._wait_admitted()

    async def _denied(self) -> str | None:
        hit = await self._page_has_text(list(DENIED_TEXT))
        return DENIED_TEXT[hit] if hit else None

    async def _wait_admitted(self) -> None:
        deadline = time.monotonic() + self.join_timeout_s
        announced = False
        while time.monotonic() < deadline:
            if await self.in_call():
                return
            if reason := await self._denied():
                raise JoinError(reason)
            if not announced and await self._page_has_text(WAITING_TEXT):
                announced = True
                await self._status("waiting_admission", "Waiting in the Teams lobby")
            await asyncio.sleep(1.0)
        raise JoinError(f"Not admitted within {self.join_timeout_s} seconds")

    async def in_call(self) -> bool:
        return await self._first_visible(LEAVE_BUTTON) is not None

    async def end_reason(self) -> str | None:
        if self.page is None or self.page.is_closed():
            return "Browser closed"
        if await self.in_call():
            return self._leave_button_gone(True)
        hit = await self._page_has_text(list(ENDED_TEXT))
        if hit:
            return ENDED_TEXT[hit]
        return self._leave_button_gone(False)

    async def _type_chat(self, text: str) -> bool:
        box = await self._first_visible(CHAT_INPUT)
        if box is None:
            await self._click_any(CHAT_TOGGLE)
            box = await self._first_visible(CHAT_INPUT, timeout_ms=5000)
        if box is None:
            return False
        await box.click()
        lines = text.split("\n")
        for i, line in enumerate(lines):
            if line:
                await box.press_sequentially(line, delay=0)
            if i < len(lines) - 1:
                await box.press("Shift+Enter")
        await box.press("Enter")
        return True

    async def participant_count(self) -> int | None:
        js = """() => {
          const el = document.querySelector('#roster-button, [data-tid="roster-button"], button[aria-label*="People" i], [data-participant-count]');
          if (!el) return null;
          const attr = el.getAttribute('data-participant-count');
          if (attr) return parseInt(attr, 10);
          const m = ((el.innerText || '') + ' ' + (el.getAttribute('aria-label') || '')).match(/\\b(\\d{1,4})\\b/);
          return m ? parseInt(m[1], 10) : null;
        }"""
        try:
            value = await self.page.evaluate(js)
        except Exception:  # noqa: BLE001
            return None
        return int(value) if isinstance(value, (int, float)) else None

    async def _click_leave(self) -> None:
        await self._click_any(LEAVE_BUTTON)

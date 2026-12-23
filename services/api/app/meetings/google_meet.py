"""Google Meet driver (browser automation of meet.google.com).

Selectors target the English UI (the bot forces ``hl=en``). Google changes this UI without
notice, so every step tries several selectors and the text cues live in one place below.
"""
from __future__ import annotations

import asyncio
import re
import time
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from .base import JoinError
from .browser import BrowserMeetingBot

NAME_INPUT = [
    'input[aria-label="Your name"]',
    'input[placeholder="Your name"]',
    'input[type="text"][aria-label*="name" i]',
]
JOIN_BUTTONS = [
    'button:has-text("Ask to join")',
    'button:has-text("Join now")',
    'button:has-text("Join anyway")',
    'button:has-text("Switch here")',
    '[role="button"]:has-text("Ask to join")',
    '[role="button"]:has-text("Join now")',
]
LEAVE_BUTTON = [
    'button[aria-label="Leave call"]',
    '[role="button"][aria-label="Leave call"]',
    'button[aria-label*="Leave call" i]',
]
CHAT_TOGGLE = [
    'button[aria-label="Chat with everyone"]',
    'button[aria-label*="Chat with everyone" i]',
    'button[aria-label="Open chat"]',
    'button[aria-label*="chat" i][aria-pressed="false"]',
]
CHAT_INPUT = [
    'textarea[aria-label="Send a message"]',
    'textarea[aria-label*="Send a message" i]',
    'textarea[placeholder*="Send a message" i]',
    '[contenteditable="true"][aria-label*="Send a message" i]',
]
POPUP_BUTTONS = [
    'button:has-text("Got it")',
    'button:has-text("Dismiss")',
    'button:has-text("Accept all")',
    'button:has-text("Continue without microphone and camera")',
    'button[aria-label="Close"]:visible',
]
WAITING_TEXT = ["Asking to be let in", "You'll join the call when someone lets you in", "Please wait until a meeting host"]
DENIED_TEXT = {
    "You can't join this video call": "Google Meet refused the bot (the meeting may not allow guests, or Google flagged the browser)",
    "Someone in the call denied your request": "The host denied the bot's request to join",
    "denied your request to join": "The host denied the bot's request to join",
    "No one responded to your request": "Nobody admitted the bot in time",
    "Check your meeting code": "Invalid meeting link",
    "Invalid video call name": "Invalid meeting link",
    "This meeting has ended": "The meeting has already ended",
    "You need permission to join": "The meeting requires an invitation or a signed-in account",
    "Sign in to join": "The meeting requires a signed-in Google account",
}
ENDED_TEXT = {
    "You've been removed from the meeting": "The bot was removed from the meeting",
    "You left the meeting": "Left the meeting",
    "You've left the call": "Left the meeting",
    "The call has ended": "The meeting ended",
    "The meeting has ended": "The meeting ended",
    "Return to home screen": "The meeting ended",
}


class GoogleMeetBot(BrowserMeetingBot):
    platform = "google_meet"
    chat_selectors = {
        "message": "div[data-message-id]",
        "sender": "[data-sender-name], .poVWob, .ZNiiKc",
        "senderAttr": "data-sender-name",
        "body": "[data-message-text], div[jsname='dTKtvb']",
    }

    def meeting_url(self) -> str:
        parsed = urlparse(self.url)
        query = dict(parse_qsl(parsed.query))
        query.setdefault("hl", "en")
        return urlunparse(parsed._replace(query=urlencode(query)))

    async def dismiss_popups(self) -> None:
        for _ in range(3):
            if not await self._click_any(POPUP_BUTTONS):
                break
            await asyncio.sleep(0.3)

    async def join(self) -> None:
        page = self.page
        await page.wait_for_load_state("domcontentloaded")
        deadline = time.monotonic() + 45
        # pre-join screen: wait for the name box or a join button
        while time.monotonic() < deadline:
            await self.dismiss_popups()
            if reason := await self._denied():
                raise JoinError(reason)
            name = await self._first_visible(NAME_INPUT)
            if name is not None:
                await name.fill(self.bot_name)
                break
            if await self._first_visible(JOIN_BUTTONS):
                break  # signed-in profile: no name needed
            await asyncio.sleep(0.5)
        else:
            raise JoinError("The Google Meet pre-join screen did not appear (Google may have shown a sign-in or "
                            "unsupported-browser page)")
        await asyncio.sleep(0.5)
        if not await self._click_any(JOIN_BUTTONS, timeout_ms=15000):
            raise JoinError("Could not find the 'Ask to join' / 'Join now' button")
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
                await self._status("waiting_admission", "Waiting for the host to admit the bot")
            await asyncio.sleep(1.0)
        raise JoinError(f"Not admitted within {self.join_timeout_s} seconds")

    async def in_call(self) -> bool:
        return await self._first_visible(LEAVE_BUTTON) is not None

    async def end_reason(self) -> str | None:
        if self.page is None or self.page.is_closed():
            return "Browser closed"
        hit = await self._page_has_text(list(ENDED_TEXT))
        if hit:
            return ENDED_TEXT[hit]
        return self._leave_button_gone(await self.in_call())

    async def _open_chat(self) -> bool:
        if await self._first_visible(CHAT_INPUT):
            return True
        await self._click_any(CHAT_TOGGLE)
        return await self._first_visible(CHAT_INPUT, timeout_ms=4000) is not None

    async def _type_chat(self, text: str) -> bool:
        if not await self._open_chat():
            return False
        box = await self._first_visible(CHAT_INPUT)
        if box is None:
            return False
        # Meet's composer is a textarea that sends on Enter; fill() keeps the line breaks.
        await box.click()
        await box.fill(text)
        await box.press("Enter")
        return True

    async def participant_count(self) -> int | None:
        js = """() => {
          const cands = [...document.querySelectorAll('button[aria-label*="People" i], button[aria-label*="Show everyone" i], [data-participant-count]')];
          for (const el of cands) {
            const attr = el.getAttribute('data-participant-count');
            if (attr) return parseInt(attr, 10);
            const m = ((el.innerText || '') + ' ' + (el.getAttribute('aria-label') || '')).match(/\\b(\\d{1,4})\\b/);
            if (m) return parseInt(m[1], 10);
          }
          return null;
        }"""
        try:
            value = await self.page.evaluate(js)
        except Exception:  # noqa: BLE001
            return None
        return int(value) if isinstance(value, (int, float)) else None

    async def _click_leave(self) -> None:
        await self._click_any(LEAVE_BUTTON)


def normalize_meet_url(url: str) -> str:
    url = url.strip()
    if re.fullmatch(r"[a-z]{3}-[a-z]{4}-[a-z]{3}", url):
        return f"https://meet.google.com/{url}"
    if url.startswith("meet.google.com"):
        return "https://" + url
    return url

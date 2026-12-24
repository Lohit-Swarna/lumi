"""Zoom driver: Lumi joins through the Zoom web client (https://app.zoom.us/wc/join/<id>?pwd=...).

Handles the "Join from your browser" launcher, the name and passcode boxes, the waiting room, "the host
has not started this meeting", meetings that only let signed-in users in (outcome ``auth_required``),
joining computer audio with Lumi's microphone, chat and leaving. ``zoommtg://`` app links are not
supported (use the https link). Selectors live in ``selectors/zoom.json``.
"""
from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from urllib.parse import parse_qsl, urlencode, urlparse

from .base import JoinError, failed
from .browser import BrowserMeetingBot

WEB_CLIENT_HOST = "app.zoom.us"


@dataclass(frozen=True)
class ZoomLink:
    meeting_id: str          # digits, or a personal link name for zoom.us/my/<name>
    pwd: str
    host: str
    web_client_url: str
    personal: bool = False


def parse_zoom_link(url: str) -> ZoomLink:
    """Parse zoom.us/j/<id>?pwd=, <company>.zoom.us/j/..., /w/ (webinars), /s/, /wc/join/<id>, /wc/<id>/join,
    /my/<name> and the bundled mock (``/mock/zoom/j/<id>``). Raises ValueError for zoommtg:// and other links."""
    raw = url.strip()
    if raw.lower().startswith(("zoommtg:", "zoomus:")):
        raise ValueError("Zoom app links (zoommtg://) are not supported. Use the meeting's https link.")
    if "://" not in raw:
        raw = "https://" + raw
    p = urlparse(raw)
    query = dict(parse_qsl(p.query))
    pwd = query.get("pwd", "")
    path = p.path
    mock_prefix = ""
    m = re.match(r"^(.*?/mock/zoom)(/.*)$", path)
    if m:
        mock_prefix, path = m.group(1), m.group(2)
    host = p.netloc.lower()
    if not mock_prefix and not re.search(r"(^|\.)(zoom\.us|zoomgov\.com)$", host.split(":")[0]):
        raise ValueError("Not a Zoom meeting link")
    mid = ""
    personal = False
    for pattern in (r"^/(?:j|w|s)/([\d\s-]{9,13})/?$", r"^/wc/join/([\d\s-]{9,13})/?$", r"^/wc/([\d\s-]{9,13})/(?:join|start)/?$"):
        hit = re.match(pattern, path)
        if hit:
            mid = re.sub(r"[\s-]", "", hit.group(1))
            break
    if not mid:
        hit = re.match(r"^/my/([\w.-]+)/?$", path)
        if not hit:
            raise ValueError("Unrecognised Zoom link (expected zoom.us/j/<meeting id>)")
        mid, personal = hit.group(1), True
    extra = {k: v for k, v in query.items() if k in ("pwd", "tk") and v}  # never "uname": the name is Lumi
    if mock_prefix:
        extra = dict(query)  # the mock room's scenario parameters
    qs = ("?" + urlencode(extra)) if extra else ""
    if mock_prefix:
        base = f"{p.scheme}://{p.netloc}{mock_prefix}"
    elif host.endswith("zoomgov.com"):
        base = f"https://{host}"
    else:
        base = f"https://{WEB_CLIENT_HOST}"
    if personal:
        # personal links have no numeric id; the launcher page offers "Join from your browser"
        web = f"{p.scheme}://{p.netloc}{mock_prefix}{path}{qs}"
    else:
        web = f"{base}/wc/join/{mid}{qs}"
    return ZoomLink(meeting_id=mid, pwd=pwd, host=host, web_client_url=web, personal=personal)


def zoom_web_client_url(url: str) -> str:
    return parse_zoom_link(url).web_client_url


class ZoomBot(BrowserMeetingBot):
    platform = "zoom"
    selector_platform = "zoom"
    # Zoom's web client decodes audio itself and plays it through WebAudio: tap it there too
    tap_output_audio = True

    def __init__(self, *args, **kwargs) -> None:  # noqa: ANN002, ANN003
        super().__init__(*args, **kwargs)
        self.link = parse_zoom_link(self.url)
        self._passcode_tries = 0

    def meeting_url(self) -> str:
        return self.link.web_client_url

    async def _fill_passcode(self) -> bool:
        """Fill the passcode box if it shows. Raises when Zoom asks for one and the link has none."""
        box = await self._first_visible(self.sel.el("passcode_input"))
        if box is None:
            return False
        if not self.link.pwd:
            raise JoinError("This Zoom meeting needs a passcode and the link doesn't include one",
                            failed("passcode_required"))
        if self._passcode_tries >= 2:
            raise JoinError("The meeting passcode was not accepted", failed("passcode_wrong"))
        self._passcode_tries += 1
        await box.fill(self.link.pwd)
        return True

    async def before_join_click(self) -> None:
        await self._fill_passcode()
        await super().before_join_click()

    async def after_join_click(self) -> None:
        # Zoom may show its terms prompt for guests joining from the browser
        await self._click_any(self.sel.el("terms_agree"), timeout_ms=300)

    async def while_waiting(self) -> None:
        await self._click_any(self.sel.el("terms_agree"))
        if await self._fill_passcode():  # some versions ask for the passcode after Join
            await self._click_any(self.sel.el("join_button"), timeout_ms=3000)

    async def post_join(self) -> None:
        # computer audio carries Lumi's microphone and lets Lumi hear the call
        if not await self._click_any(self.sel.el("audio_join"), timeout_ms=8000):
            await asyncio.sleep(0)
        await self._ensure_on("camera_off_button")

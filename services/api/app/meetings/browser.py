"""Playwright-driven meeting bot shared by the Google Meet, Teams and Zoom drivers.

Lumi joins as its own visible participant: display name exactly the configured bot name, camera showing
the violet orb (Chromium's fake camera playing a generated clip), microphone fed by js/inject.js. Every
platform-specific selector and text cue comes from ``selectors/<platform>.json``; this module holds the
flow that is the same everywhere:

    launch -> open link -> pre-join (launcher, name, camera/mic) -> join -> lobby (admission timeout)
      -> in call: chat, active speakers, participants, host mute, network drops (rejoin), removal,
         end of call, alone timeout, max duration -> leave

Join outcomes follow the v4 contract (``base.JOINED`` ...); failures raise ``JoinError(outcome=...)``.
"""
from __future__ import annotations

import asyncio
import base64
import inspect
import json
import logging
import os
import shutil
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from ..speech.audio import pcm16_to_float
from . import calltrace
from .base import (AUTH_REQUIRED, DECLINED, ENDED, JOINED, REMOVED, WAITING_ADMISSION, BotCallbacks, JoinError,
                   MeetingBot, failed)
from .selectors import SelectorSet, load_selectors

log = logging.getLogger(__name__)
INJECT_JS = (Path(__file__).parent / "js" / "inject.js").read_text()

BASE_ARGS = [
    "--use-fake-ui-for-media-stream",          # grant camera/microphone without a prompt
    "--use-fake-device-for-media-stream",      # fake camera (plays the orb clip) instead of real devices
    "--autoplay-policy=no-user-gesture-required",
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-sync",
    "--disable-extensions",
    "--disable-component-update",
    "--disable-background-timer-throttling",   # keep audio capture and polling running at full speed
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-features=TranslateUI,MediaRouter,DialMediaRouteProvider,GlobalMediaControls",
    "--password-store=basic",
    "--use-mock-keychain",                     # macOS: never ask for the keychain
    "--window-size=1280,800",
    "--lang=en-US",
]
# a robot check in a frame: reCAPTCHA, hCaptcha, Arkose, Cloudflare Turnstile
CHALLENGE_FRAME_JS = """() => [...document.querySelectorAll('iframe')].some(f => {
  const r = f.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && /recaptcha|hcaptcha|arkoselabs|funcaptcha|challenges\\.cloudflare|captcha/i.test(
    (f.src || '') + ' ' + (f.title || ''));
})"""
# kept for code that imported the old name
CHROMIUM_ARGS = BASE_ARGS


def chromium_args(*, video_file: Path | None = None, headless: bool = True) -> list[str]:
    args = list(BASE_ARGS)
    if video_file is not None:
        args.append(f"--use-file-for-fake-video-capture={video_file}")
    if sys.platform.startswith("linux"):
        args += ["--no-sandbox", "--disable-dev-shm-usage"]
    if headless:
        args.append("--headless=new")  # the new headless mode: the full browser, no window
    return args


def find_system_browser() -> str:
    """The user's installed Chrome or Edge (desktop), or a system Chromium; "" when none is found."""
    cands: list[str] = []
    if sys.platform == "darwin":
        for root in ("/Applications", str(Path.home() / "Applications")):
            cands += [f"{root}/Google Chrome.app/Contents/MacOS/Google Chrome",
                      f"{root}/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                      f"{root}/Chromium.app/Contents/MacOS/Chromium"]
    elif sys.platform.startswith("win"):
        for env in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
            base = os.environ.get(env)
            if base:
                cands += [rf"{base}\Google\Chrome\Application\chrome.exe",
                          rf"{base}\Microsoft\Edge\Application\msedge.exe"]
    else:
        for name in ("google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable",
                     "chromium", "chromium-browser"):
            found = shutil.which(name)
            if found:
                cands.append(found)
    for c in cands:
        if c and Path(c).is_file():
            return c
    return ""


def has_display() -> bool:
    if not sys.platform.startswith("linux"):
        return True
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


@dataclass
class BotOptions:
    """Timers and browser choices for one bot (``bot`` runtime settings + engine settings)."""
    admission_timeout_s: float = 600.0
    alone_timeout_s: float = 120.0
    max_duration_s: float = 8 * 3600.0
    headless: bool = True
    executable_path: str = ""
    prefer_system_browser: bool = False   # desktop: the user's Chrome/Edge before Playwright's Chromium
    profile_dir: Path | None = None       # a signed-in dedicated profile (python -m app.tools.login), else clean
    run_dir: Path | None = None           # where the clean per-run profiles are created (deleted on close)
    data_dir: Path | None = None          # where the orb clip is cached
    camera: bool = True                   # show the orb on Lumi's camera
    prejoin_timeout_s: float = 60.0
    network_grace_s: float = 30.0         # a "reconnecting" banner may stay this long before Lumi rejoins
    rejoin_limit: int = 3                 # rejoins allowed ...
    rejoin_window_s: float = 300.0        # ... within this window
    rejoin_backoff_s: float = 5.0
    gone_grace_s: float = 10.0            # call controls may vanish briefly (layout changes, overlays)
    tick_s: float = 0.5                   # speaker polling; other checks run every 2nd/4th tick
    page_timeout_ms: int = 60000


async def _maybe_await(value: Any) -> None:
    if inspect.isawaitable(value):
        await value


class BrowserMeetingBot(MeetingBot):
    #: key into selectors/*.json (subclasses set it)
    selector_platform: str = ""
    #: tap audio where the web client plays it (WebAudio) instead of only WebRTC tracks
    tap_output_audio: bool = False

    def __init__(self, url: str, bot_name: str, callbacks: BotCallbacks, *, headless: bool = True,
                 executable_path: str = "", profile_dir: Path | None = None, join_timeout_s: float | None = None,
                 leave_when_alone_s: float | None = None, max_minutes: float | None = None,
                 options: BotOptions | None = None):
        opts = options or BotOptions(headless=headless, executable_path=executable_path, profile_dir=profile_dir)
        if join_timeout_s is not None:
            opts.admission_timeout_s = float(join_timeout_s)
        if leave_when_alone_s is not None:
            opts.alone_timeout_s = float(leave_when_alone_s)
        if max_minutes is not None:
            opts.max_duration_s = float(max_minutes) * 60
        self.opts = opts
        self.url = url
        self.bot_name = bot_name
        self.cb = callbacks
        self.sel: SelectorSet = load_selectors(self.selector_platform or self.platform)
        # which element key a selector list belongs to, so lookups can be recorded in the call trace
        self._sel_keys: dict[tuple[str, ...], str] = {tuple(v): k for k, v in self.sel.elements.items()}
        self.trace = calltrace.start_trace(self.platform, self.sel.version, self.sel.checked, list(self.sel.elements))
        self.trace.link = calltrace.url_shape(url)
        self._trace_logged = False
        self.outcome = ""
        self.muted_by_host = False
        self._pw = None
        self._browser = None
        self._context = None
        self._run_profile: Path | None = None
        self.page = None
        self._ended = asyncio.Event()
        self._end_reason = ""
        self._monitor_task: asyncio.Task | None = None
        self._sent_recently: list[str] = []
        self._chat_lock = asyncio.Lock()
        self._t0 = 0.0
        self._joined_at = 0.0
        self._rejoining = False
        self._leaving = False
        self._rejoin_times: list[float] = []
        self.rejoins = 0
        self._crashed = False
        self._speaking: dict[str, float] = {}
        self._participants: list[str] | None = None
        self._participant_count: int | None = None
        self._self_check_done = False
        self.missing_elements: list[str] = []
        self._mute_reported = False
        self._network_since: float | None = None
        self._gone_since: float | None = None
        self.video_file: Path | None = None
        self.audio_chunks = 0

    # ------------------------------------------------------------ compatibility accessors
    @property
    def headless(self) -> bool:
        return self.opts.headless

    @property
    def join_timeout_s(self) -> float:
        return self.opts.admission_timeout_s

    # ------------------------------------------------------------ platform hooks
    def meeting_url(self) -> str:
        return self.url

    async def before_join_click(self) -> None:
        """Called on the pre-join screen after the name was entered (camera/mic, passcode ...)."""
        await self._ensure_on("camera_off_button")
        await self._ensure_on("mic_off_button")

    async def after_join_click(self) -> None:
        return None

    async def while_waiting(self) -> None:
        """Called every second while Lumi waits in the lobby."""
        return None

    async def post_join(self) -> None:
        """Called once in the call (and after every rejoin): join audio, camera ..."""
        return None

    # ------------------------------------------------------------ events
    async def _status(self, status: str, detail: str = "") -> None:
        if self._rejoining:
            return  # the meeting stays "in_meeting" while Lumi reconnects; events say what happens
        await _maybe_await(self.cb.on_status(status, detail))

    async def _event(self, kind: str, detail: dict[str, Any] | None = None) -> None:
        try:
            await _maybe_await(self.cb.on_event(kind, detail or {}))
        except Exception:  # noqa: BLE001
            log.exception("on_event(%s) failed", kind)

    def _now(self) -> float:
        return round(time.monotonic() - self._t0, 3)

    # ------------------------------------------------------------ launch
    async def _resolve_executable(self) -> str:
        if self.opts.executable_path:
            return self.opts.executable_path
        if self.opts.prefer_system_browser:
            found = find_system_browser()
            if found:
                return found
        try:
            bundled = self._pw.chromium.executable_path
            if bundled and Path(bundled).exists():
                return ""
        except Exception:  # noqa: BLE001
            pass
        return find_system_browser()

    async def _launch(self) -> None:
        from playwright.async_api import async_playwright

        if self.opts.camera and self.opts.data_dir is not None:
            from .orb import orb_video_path
            self.video_file = await asyncio.to_thread(orb_video_path, self.opts.data_dir)
        headless = self.opts.headless
        if not headless and not has_display():
            log.warning("no display for a visible browser window; using the headless browser")
            headless = True
        self._pw = await async_playwright().start()
        exe = await self._resolve_executable()
        low = exe.lower()
        self.trace.environment.update({
            "browser_kind": "Edge" if "msedge" in low or "edge" in low else "Chrome" if "chrome" in low
            else "Chromium" if exe else "bundled Chromium",
            "window": not headless, "camera_clip": self.video_file is not None})
        kw: dict[str, Any] = {
            # headless=False + --headless=new: Playwright's own headless flag would pick the old headless shell
            "headless": False,
            "args": chromium_args(video_file=self.video_file, headless=headless),
            "ignore_default_args": ["--mute-audio", "--enable-automation"],
            "viewport": {"width": 1280, "height": 800}, "locale": "en-US",
            "permissions": ["microphone", "camera", "notifications"],
        }
        if exe:
            kw["executable_path"] = exe
        profile = self.opts.profile_dir
        if profile and profile.exists() and any(profile.iterdir()):
            user_data = str(profile)  # a signed-in dedicated account
            self.trace.environment["profile"] = "signed-in profile"
        else:
            base = self.opts.run_dir
            if base is not None:
                base.mkdir(parents=True, exist_ok=True)
            self._run_profile = Path(tempfile.mkdtemp(prefix="run-", dir=str(base) if base else None))
            user_data = str(self._run_profile)
            self.trace.environment["profile"] = "clean"
        self._context = await self._pw.chromium.launch_persistent_context(user_data, **kw)
        config = {"botName": self.bot_name, "nativeVideo": self.video_file is not None,
                  "tapOutput": self.tap_output_audio}
        await self._context.add_init_script(f"window.__maConfig = {json.dumps(config)};\n{INJECT_JS}")
        await self._context.expose_binding("__maAudio", self._on_audio_binding)
        page = self._context.pages[0] if self._context.pages else await self._context.new_page()
        await self._use_page(page)

    async def _use_page(self, page: Any) -> None:
        self.page = page
        self._crashed = False
        page.on("crash", lambda *_: setattr(self, "_crashed", True))
        try:  # the new headless mode says "HeadlessChrome" in its user agent; present the normal browser
            cdp = await self._context.new_cdp_session(page)
            ua = await page.evaluate("() => navigator.userAgent")
            b = calltrace.browser_from_user_agent(ua)
            self.trace.environment["browser"] = f"{b['name']} {b['version']}".strip()
            if "Headless" in ua:
                await cdp.send("Network.setUserAgentOverride", {"userAgent": ua.replace("HeadlessChrome", "Chrome")})
        except Exception as e:  # noqa: BLE001
            log.debug("user agent override skipped: %s", e)

    async def _on_audio_binding(self, _source: Any, b64: str, _peak: float = 0.0) -> None:
        self.audio_chunks += 1
        self.trace.counts["audio_chunks"] = self.audio_chunks
        if self.audio_chunks == 1:
            self.trace.first("audio")
        audio = pcm16_to_float(base64.b64decode(b64))
        await _maybe_await(self.cb.on_audio(audio))

    # ------------------------------------------------------------ join
    async def start(self) -> None:
        await self._status("launching", "Starting the browser")
        self.trace.step("launch")
        try:
            try:
                await self._launch()
            except Exception as e:  # noqa: BLE001
                raise JoinError(f"Could not start the browser: {e}", failed("browser_launch")) from e
            self.trace.step("browser_started")
            await self._status("joining", f"Opening the {self.label()} meeting")
            await self._open_and_join()
            self._t0 = self._joined_at = time.monotonic()
            self.outcome = JOINED
            self.trace.step("in_call")
            await self._after_join(first=True)
        except JoinError as e:
            self.outcome = e.outcome
            await self._capture_outline(e.outcome)
            self.trace.finish(e.outcome, str(e))
            await self.close()
            raise
        except Exception as e:  # noqa: BLE001
            self.outcome = failed("browser_error")
            await self._capture_outline(self.outcome)
            self.trace.finish(self.outcome, f"{type(e).__name__}: {e}")
            await self.close()
            raise JoinError(f"Could not join the meeting: {e}", self.outcome) from e
        await self._status("in_meeting", "Joined the call")
        self._monitor_task = asyncio.create_task(self._monitor(), name=f"monitor-{self.platform}")

    def label(self) -> str:
        return {"google_meet": "Google Meet", "teams": "Teams", "zoom": "Zoom"}.get(self.sel.platform, "")

    async def _open_and_join(self) -> None:
        url = self.meeting_url()
        self.trace.step("open_page", **{"to": "{host}{path}".format(**calltrace.url_shape(url))})
        try:
            await self.page.goto(url, wait_until="domcontentloaded", timeout=self.opts.page_timeout_ms)
        except Exception as e:  # noqa: BLE001
            raise JoinError(f"Could not open the meeting page: {e}", failed("page_load")) from e
        try:
            self.trace.step("page_opened", at="{host}{path}".format(**calltrace.url_shape(self.page.url)))
        except Exception:  # noqa: BLE001
            pass
        await self.join()

    async def join(self) -> None:
        deadline = time.monotonic() + self.opts.prejoin_timeout_s
        while True:
            if err := await self._classify_blocker():
                raise err
            await self._click_any(self.sel.el("launcher_continue"))
            await self._click_any(self.sel.el("cookie_banner"))  # the most private choice only
            await self.dismiss_popups()
            if await self.in_call():
                self.trace.step("join_screen", kind="already_in_call")
                return  # e.g. a signed-in profile that joins straight away
            name = await self._first_visible(self.sel.el("name_input"))
            if name is not None:
                self.trace.step("join_screen", kind="name_box")
                await name.fill(self.bot_name)
                self.trace.step("name_entered")
                break
            if await self._first_visible(self.sel.el("join_button")):
                self.trace.step("join_screen", kind="join_button_without_name_box")
                break  # signed-in profile: no name box
            if time.monotonic() >= deadline:
                await self._raise_if_verification()
                raise JoinError(f"The {self.label()} join screen did not appear", failed("prejoin_not_found"))
            await asyncio.sleep(0.5)
        await self.before_join_click()
        await asyncio.sleep(0.3)
        if not await self._click_any(self.sel.el("join_button"), timeout_ms=15000):
            if err := await self._classify_blocker():
                raise err
            await self._raise_if_verification()
            raise JoinError(f"Could not find the {self.label()} join button", failed("join_button_not_found"))
        self.trace.step("join_clicked")
        await self.after_join_click()
        await self._wait_admitted()

    async def _raise_if_verification(self) -> None:
        """A robot check (CAPTCHA) or the site's own error page instead of the join screen: say so plainly."""
        text = await self._page_text()
        try:  # reCAPTCHA, hCaptcha and the like live in a frame, so their words are not in the page text
            challenge = bool(await self.page.evaluate(CHALLENGE_FRAME_JS))
        except Exception:  # noqa: BLE001
            challenge = False
        if challenge:
            self.trace.step("page_says", cue="verification", phrase="challenge_frame")
        if challenge or self._has(text, "verification"):
            raise JoinError(f"{self.label()} asked {self.bot_name} to prove it isn't a robot", failed("verification"))
        if self._has(text, "error_page"):
            raise JoinError(f"{self.label()} showed an error page instead of the join screen", failed("site_error"))

    async def _wait_admitted(self) -> None:
        started = time.monotonic()
        deadline = started + self.opts.admission_timeout_s
        announced = ""
        while time.monotonic() < deadline:
            if await self.in_call():
                self.trace.step("admitted", waited_s=round(time.monotonic() - started, 1))
                return
            if err := await self._classify_blocker():
                raise err
            text = await self._page_text()
            detail = ""
            if self._has(text, "not_started"):
                detail = "Waiting for the host to start the meeting"
            elif self._has(text, "waiting"):
                detail = f"Waiting for the host to let {self.bot_name} in"
            if detail and detail != announced:
                announced = detail
                self.trace.step("waiting", kind="not_started" if "start" in detail else "lobby")
                self.outcome = WAITING_ADMISSION
                await self._status("waiting_admission", detail)
            await self.while_waiting()
            await asyncio.sleep(1.0)
        minutes = self.opts.admission_timeout_s / 60
        raise JoinError(f"Nobody let {self.bot_name} in within {minutes:g} minutes", failed("admission_timeout"))

    async def _classify_blocker(self) -> JoinError | None:
        """A page that says Lumi cannot (or can no longer) get in, as a JoinError with its outcome."""
        text = await self._page_text()
        checks = [
            ("auth_required", AUTH_REQUIRED, "This meeting only lets in people who are signed in"),
            ("invalid_link", failed("invalid_link"), "The meeting link doesn't work"),
            ("blocked", failed("blocked"), f"{self.label()} didn't let {self.bot_name} join from the browser"),
            ("declined", DECLINED, f"The host denied {self.bot_name}'s request to join"),
            ("admission_timeout", failed("admission_timeout"), f"Nobody let {self.bot_name} in"),
            ("passcode_wrong", failed("passcode_wrong"), "The meeting passcode was not accepted"),
            ("ended_before_join", ENDED, "The meeting has already ended"),
        ]
        for key, outcome, message in checks:
            if self._has(text, key):
                return JoinError(message, outcome)
        return None

    async def _after_join(self, first: bool) -> None:
        await self.dismiss_popups()
        await self.post_join()
        await self._prime_chat()
        await self._unmute_on_entry()
        if first and not self._self_check_done:
            self._self_check_done = True
            await asyncio.sleep(0.5)
            missing = await self.self_check()
            if missing:
                await self._event("platform_changed", {"platform": self.sel.platform, "missing": missing,
                                                       "selectors_version": self.sel.version})

    async def self_check(self) -> list[str]:
        """Verify the chat, leave, participant list and speaker/caption hooks exist; returns missing groups."""
        missing: list[str] = []
        for group, keys in self.sel.self_check.items():
            found = ""
            for key in keys:
                for i, selector in enumerate(self.sel.el(key)):
                    try:
                        if await self.page.locator(selector).count() > 0:
                            found = f"{key}#{i}"
                            break
                    except Exception:  # noqa: BLE001
                        continue
                if found:
                    break
            self.trace.self_check[group] = found or None
            if not found:
                missing.append(group)
        self.missing_elements = missing
        if missing:
            await self._capture_outline("self_check_missing:" + ",".join(missing))
        return missing

    async def _ensure_on(self, element: str) -> bool:
        """Click a 'turn on camera/microphone' button if it is showing; True when something was clicked."""
        return await self._click_any(self.sel.el(element))

    async def _unmute_on_entry(self) -> None:
        if not await self._mic_muted():
            return
        await self._ensure_on("mic_off_button")
        await asyncio.sleep(1.0)
        if await self._mic_muted():  # the host does not let participants unmute themselves
            await self._host_muted("Lumi was muted when it joined")

    async def _mic_muted(self) -> bool:
        return await self._first_visible(self.sel.el("mic_off_button")) is not None

    async def _host_muted(self, detail: str = "") -> None:
        if self._mute_reported:
            return
        self._mute_reported = True
        self.muted_by_host = True
        try:
            await self.stop_speaking()
        except Exception:  # noqa: BLE001
            pass
        await self._event("muted_by_host", {"detail": detail})

    async def _prime_chat(self) -> None:
        """Mark chat history that existed before Lumi joined as already seen."""
        if self.sel.chat.get("message"):
            try:
                await self.page.evaluate("s => window.__ma.markChatSeen(s)", self.sel.chat["message"])
            except Exception:  # noqa: BLE001
                pass

    # ------------------------------------------------------------ in call
    async def in_call(self) -> bool:
        return await self._first_visible(self.sel.el("leave_button")) is not None

    async def _monitor(self) -> None:
        tick = 0
        alone_since: float | None = None
        last_popup = time.monotonic()
        while not self._ended.is_set():
            if self._leaving:
                await asyncio.sleep(self.opts.tick_s)
                continue
            try:
                if self.page is None or self.page.is_closed():
                    if self._context is None:
                        self._finish("The browser was closed", failed("browser_closed"))
                        break
                    await self._rejoin("the meeting tab closed")
                    continue
                if self._crashed:
                    await self._rejoin("the meeting tab crashed")
                    continue
                await self._poll_speakers()
                if tick % 2 == 0:
                    if await self._check_call_state():
                        if self._ended.is_set():
                            break
                        tick += 1
                        continue
                    await self._poll_chat()
                if tick % 4 == 0:
                    count = await self._poll_participants()
                    now = time.monotonic()
                    if count is not None and count <= 1:
                        alone_since = alone_since or now
                        if now - alone_since >= self.opts.alone_timeout_s:
                            await self._leave_with(f"Everyone else left, so {self.bot_name} left too", ENDED)
                            break
                    else:
                        alone_since = None
                    if now - self._joined_at >= self.opts.max_duration_s:
                        hours = self.opts.max_duration_s / 3600
                        await self._leave_with(f"{self.bot_name} reached its maximum stay of {hours:g} hours", ENDED)
                        break
                    if now - last_popup > 10:
                        await self.dismiss_popups()
                        last_popup = now
            except Exception as e:  # noqa: BLE001
                if self.page is None or self.page.is_closed():
                    continue
                log.debug("monitor tick failed: %s", e)
            tick += 1
            await asyncio.sleep(self.opts.tick_s)
        await self._end_all_speakers()

    async def _check_call_state(self) -> bool:
        """Removal, end, network loss and host mute. True when the tick should stop here."""
        text = await self._page_text()
        in_call = await self.in_call()
        if self._has(text, "removed"):
            await self._event("removed", {})
            self._finish(f"The host removed {self.bot_name} from the meeting", REMOVED)
            return True
        if self._has(text, "ended") and not (in_call and self._has(text, "network_lost")):
            self._finish("The meeting ended", ENDED)
            return True
        offline = await self._offline()
        if self._has(text, "network_failed") or (not in_call and await self._first_visible(self.sel.el("rejoin_button"))
                                                 and (offline or self._network_since is not None)):
            await self._rejoin("the connection to the call was lost")
            return True
        if self._has(text, "network_lost") or offline:
            now = time.monotonic()
            if self._network_since is None:
                self._network_since = now
                await self._event("network_lost", {})
            elif now - self._network_since >= self.opts.network_grace_s:
                await self._rejoin("the connection did not come back")
                return True
            return True  # don't read chat or judge the call while the page reconnects
        self._network_since = None
        if self._has(text, "muted_by_host"):
            await self._host_muted("The host muted Lumi")
        elif not self.muted_by_host and await self._mic_muted():
            await self._host_muted("Lumi's microphone was turned off")
        if not in_call:
            now = time.monotonic()
            self._gone_since = self._gone_since or now
            if now - self._gone_since >= self.opts.gone_grace_s:
                await self._capture_outline("call_controls_gone")
                self._finish("The call is no longer active", ENDED)
            return True
        self._gone_since = None
        return False

    async def _offline(self) -> bool:
        try:
            return bool(await self.page.evaluate("() => !!(window.__ma && window.__ma.state().offline)"))
        except Exception:  # noqa: BLE001
            return False

    async def _rejoin(self, why: str) -> None:
        await self._end_all_speakers()
        self._network_since = None
        self._gone_since = None
        while not self._ended.is_set():
            now = time.monotonic()
            self._rejoin_times = [t for t in self._rejoin_times if now - t < self.opts.rejoin_window_s]
            if len(self._rejoin_times) >= self.opts.rejoin_limit:
                self._finish(f"{self.bot_name} lost the connection to the call and couldn't get back in",
                             failed("network"))
                return
            self._rejoin_times.append(now)
            self.rejoins += 1
            attempt = len(self._rejoin_times)
            log.info("%s: rejoining (%s), attempt %d", self.platform, why, attempt)
            self.trace.step("rejoin", attempt=attempt, why=why)
            self.trace.count("rejoins")
            await self._event("rejoining", {"attempt": attempt, "reason": why})
            self._rejoining = True
            try:
                if self.page is None or self.page.is_closed() or self._crashed:
                    if self.page is not None and not self.page.is_closed():
                        await self.page.close()
                    await self._use_page(await self._context.new_page())
                await self._open_and_join()
                self.outcome = JOINED
                await self._after_join(first=False)
                await self._event("rejoined", {"attempt": attempt})
                return
            except JoinError as e:
                if e.outcome in (DECLINED, REMOVED, ENDED, AUTH_REQUIRED):
                    outcome = REMOVED if e.outcome == DECLINED else e.outcome
                    if outcome == REMOVED:
                        await self._event("removed", {})
                    self._finish(str(e), outcome)
                    return
                log.info("rejoin attempt %d failed: %s", attempt, e)
            except Exception as e:  # noqa: BLE001
                log.info("rejoin attempt %d failed: %s", attempt, e)
            finally:
                self._rejoining = False
            await asyncio.sleep(self.opts.rejoin_backoff_s)

    def _finish(self, reason: str, outcome: str = ENDED) -> None:
        if not self._ended.is_set():
            self._end_reason = reason
            self.outcome = outcome
            self.trace.finish(outcome, reason)
            self._ended.set()

    async def _leave_with(self, reason: str, outcome: str) -> None:
        self._leaving = True
        await self._click_leave()
        self._finish(reason, outcome)

    # ------------------------------------------------------------ speakers and participants
    def _is_self(self, name: str) -> bool:
        n = name.strip().lower()
        b = self.bot_name.lower()
        return n in {"you", "", b, f"{b} (guest)", f"{b} (you)", "du", "vous", "tú"}

    async def _poll_speakers(self) -> None:
        try:
            names = await self.page.evaluate("c => window.__ma.scanSpeakers(c)", self._speaker_cfg())
        except Exception:  # noqa: BLE001
            return
        now = self._now()
        current = {n for n in names or [] if not self._is_self(n)}
        for name in [n for n in self._speaking if n not in current]:
            start = self._speaking.pop(name)
            await _maybe_await(self.cb.on_speaker(name, start, now))
        for name in sorted(current - set(self._speaking)):
            self.trace.speaker(name)
            self._speaking[name] = now
            await _maybe_await(self.cb.on_speaker(name, now, None))

    async def _end_all_speakers(self) -> None:
        now = self._now() if self._t0 else 0.0
        for name, start in list(self._speaking.items()):
            self._speaking.pop(name, None)
            try:
                await _maybe_await(self.cb.on_speaker(name, start, now))
            except Exception:  # noqa: BLE001
                pass

    def _speaker_cfg(self) -> dict[str, Any]:
        p = self.sel.participants
        s = self.sel.speaker
        return {"tile": s.get("tile", []), "speaking": s.get("speaking", []), "active_name": s.get("active_name", []),
                "tile_name": p.get("tile_name", []), "name_attrs": p.get("name_attrs", []),
                "ignore_names": p.get("ignore_names", [])}

    async def _poll_participants(self) -> int | None:
        try:
            res = await self.page.evaluate("c => window.__ma.scanParticipants(c)", self.sel.participants)
        except Exception:  # noqa: BLE001
            return self._participant_count
        names = sorted({n for n in res.get("names") or [] if not self._is_self(n)})
        count = res.get("count")
        if names != self._participants:
            self._participants = names
            await _maybe_await(self.cb.on_participants(list(names)))
        if not isinstance(count, (int, float)):
            # no count badge: the tiles (others + Lumi) once we have seen any
            count = len(names) + 1 if names or self._participant_count is not None else None
        self._participant_count = int(count) if count is not None else None
        self.trace.participants(self._participant_count)
        return self._participant_count

    async def participant_count(self) -> int | None:
        return self._participant_count

    @property
    def participants(self) -> list[str]:
        return list(self._participants or [])

    # ------------------------------------------------------------ chat
    async def _poll_chat(self) -> None:
        if not self.sel.chat.get("message"):
            return
        messages = await self.page.evaluate("s => window.__ma.scanChat(s)", self.sel.chat_js())
        for m in messages:
            sender, text = m.get("sender", ""), m.get("text", "")
            if self._is_own(sender, text):
                continue
            self.trace.count("chat_seen")
            self.trace.first("chat")
            await _maybe_await(self.cb.on_chat(sender, text))

    def _is_own(self, sender: str, text: str) -> bool:
        if self._is_self(sender):
            return True
        norm = " ".join(text.split())
        return any(norm and (norm == sent or norm.startswith(sent[:60])) for sent in self._sent_recently)

    async def _open_chat(self):  # noqa: ANN202
        box = await self._first_visible(self.sel.el("chat_input"))
        if box is None:
            await self._click_any(self.sel.el("chat_toggle"))
            box = await self._first_visible(self.sel.el("chat_input"), timeout_ms=5000)
        return box

    async def _type_chat(self, text: str) -> bool:
        box = await self._open_chat()
        if box is None:
            return False
        tag = (await box.evaluate("e => e.tagName")).lower()
        await box.click()
        if tag in ("textarea", "input"):
            await box.fill(text)  # keeps the line breaks; Enter sends
        else:  # rich text editors: Shift+Enter is a line break
            lines = text.split("\n")
            for i, line in enumerate(lines):
                if line:
                    await box.press_sequentially(line, delay=0)
                if i < len(lines) - 1:
                    await box.press("Shift+Enter")
        await box.press("Enter")
        return True

    async def send_chat(self, text: str) -> bool:
        if self.page is None or self._ended.is_set():
            return False
        async with self._chat_lock:
            self._sent_recently = (self._sent_recently + [" ".join(text.split())])[-20:]
            try:
                ok = await self._type_chat(text)
            except Exception as e:  # noqa: BLE001
                log.warning("sending chat failed: %s", e)
                ok = False
            self.trace.count("chat_sent" if ok else "chat_send_failed")
            if not ok and self.trace.counts["chat_send_failed"] == 1:
                await self._capture_outline("chat_send_failed")
            return ok

    # ------------------------------------------------------------ audio, screen, leave
    async def wait_until_ended(self) -> str:
        await self._ended.wait()
        await self.close()
        return self._end_reason

    async def speak(self, wav: bytes) -> float:
        if self.page is None or self._ended.is_set() or self.muted_by_host:
            return 0.0
        return float(await self.page.evaluate("b => window.__ma.play(b)", base64.b64encode(wav).decode()))

    async def stop_speaking(self) -> None:
        if self.page is not None and not self.page.is_closed():
            await self.page.evaluate("() => window.__ma.stopSpeaking()")

    async def screenshot_shared_screen(self) -> bytes | None:
        if self.page is None or self.page.is_closed() or self._ended.is_set():
            return None
        try:
            info = await self.page.evaluate("c => window.__ma.findShare(c)", self.sel.screen_share)
            if not info:
                return None
            return await self.page.locator('[data-ma-share="1"]').first.screenshot(type="png", timeout=5000)
        except Exception as e:  # noqa: BLE001
            log.info("screen capture failed: %s", e)
            return None

    async def dismiss_popups(self) -> None:
        for _ in range(3):
            if not await self._click_any(self.sel.el("popup_dismiss")):
                break
            await asyncio.sleep(0.3)

    async def _click_leave(self) -> None:
        try:
            if await self._click_any(self.sel.el("leave_button")):
                await self._click_any(self.sel.el("leave_confirm"), timeout_ms=1500)
        except Exception:  # noqa: BLE001
            pass

    async def leave(self) -> None:
        if not self._ended.is_set():
            self._leaving = True  # the monitor must not read our own "you left" screen as the call ending
            await self._click_leave()
        self._finish("Left the meeting", ENDED)

    async def _capture_outline(self, reason: str) -> None:
        """Record which screen Lumi is on: a redacted outline of its controls and every text cue it shows."""
        if self.page is None or self.trace.outline is not None:
            return
        try:
            if self.page.is_closed():
                return
            raw = await asyncio.wait_for(self.page.evaluate(calltrace.OUTLINE_JS), 5)
            self.trace.set_outline(raw, reason)
            text = await self._page_text()
            for key in self.sel.texts:
                self._has(text, key)  # records each cue on the screen
        except Exception as e:  # noqa: BLE001
            log.debug("page outline skipped: %s", e)

    def _log_trace(self) -> None:
        if not self._trace_logged:
            self._trace_logged = True
            if not self.trace.ended_at:
                self.trace.finish(self.outcome or "closed", self._end_reason)
            log.info("%s", self.trace.summary())

    async def close(self) -> None:
        self._log_trace()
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
        if self._run_profile is not None:
            shutil.rmtree(self._run_profile, ignore_errors=True)
            self._run_profile = None

    async def diagnostics(self) -> dict:
        info: dict[str, Any] = {"audio_chunks": self.audio_chunks, "platform": self.sel.platform,
                                "selectors_version": self.sel.version, "outcome": self.outcome,
                                "muted_by_host": self.muted_by_host, "rejoins": self.rejoins,
                                "missing_elements": self.missing_elements, "call_report": self.trace.id,
                                "participants": self.participant_count_or_none()}
        if self.page is not None and not self.page.is_closed():
            try:
                info.update(await self.page.evaluate("() => window.__ma.state()"))
            except Exception as e:  # noqa: BLE001
                info["error"] = str(e)
        return info

    def participant_count_or_none(self) -> int | None:
        return self._participant_count

    # ------------------------------------------------------------ helpers for drivers
    async def _page_text(self) -> str:
        exclude = list(self.sel.chat.get("container") or [])
        if self.sel.chat.get("message"):
            exclude.append(self.sel.chat["message"])
        try:
            return (await self.page.evaluate("s => window.__ma ? window.__ma.pageText(s) : document.body.innerText",
                                              exclude)).lower()
        except Exception:  # noqa: BLE001
            return ""

    def _has(self, text: str, key: str) -> str | None:
        for i, phrase in enumerate(self.sel.text(key)):
            if phrase.lower() in text:
                self.trace.saw_cue(key, i)
                return phrase
        return None

    async def _page_has_text(self, phrases: list[str]) -> str | None:
        text = await self._page_text()
        for p in phrases:
            if p.lower() in text:
                return p
        return None

    async def _first_visible(self, selectors: list[str], timeout_ms: int = 0):  # noqa: ANN202
        """Return the first locator among selectors that is visible (optionally waiting)."""
        deadline = time.monotonic() + timeout_ms / 1000
        key = self._sel_keys.get(tuple(selectors))
        while True:
            for i, sel in enumerate(selectors):
                loc = self.page.locator(sel).first
                try:
                    if await loc.is_visible():
                        if key:
                            self.trace.saw_element(key, i)
                        return loc
                except Exception:  # noqa: BLE001
                    continue
            if time.monotonic() >= deadline:
                if key:
                    self.trace.saw_element(key, None)
                return None
            await asyncio.sleep(0.25)

    async def _click_any(self, selectors: list[str], timeout_ms: int = 0) -> bool:
        if not selectors:
            return False
        loc = await self._first_visible(selectors, timeout_ms)
        if loc is None:
            return False
        key = self._sel_keys.get(tuple(selectors), "")
        try:
            await loc.click(timeout=3000)
            if key:
                self.trace.clicked(key, True)
            return True
        except Exception:  # noqa: BLE001
            if key:
                self.trace.clicked(key, False)
            return False


def audio_seconds(chunks: list[np.ndarray], rate: int = 16000) -> float:
    return sum(c.size for c in chunks) / rate


__all__ = ["BrowserMeetingBot", "BotOptions", "chromium_args", "find_system_browser", "audio_seconds"]

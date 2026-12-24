"""v4 meeting bot: Lumi joins the bundled Google Meet / Teams / Zoom mock rooms with a real Chromium.

The mock rooms (app/meetings/mock) imitate each web client's DOM, lobby, admission, decline, removal,
host mute, end of call, network drops, people leaving, screen sharing, active speakers and chat; the
bots use the same selector files as against the real sites. Timers are shortened.
"""
from __future__ import annotations

import asyncio
import http.server
import threading
from pathlib import Path
from typing import Any

import pytest

from app.meetings import (AUTH_REQUIRED, DECLINED, ENDED, REMOVED, BotCallbacks, BotOptions, JoinError,
                          detect_platform)
from app.meetings.google_meet import GoogleMeetBot
from app.meetings.teams import TeamsBot
from app.meetings.zoom import ZoomBot

from .conftest import chromium_path

pytestmark = pytest.mark.browser
BROWSER = chromium_path()
if BROWSER is None:
    pytest.skip("no Chromium available (set MA_BROWSER_EXECUTABLE or run `playwright install chromium`)",
                allow_module_level=True)

MOCK_DIR = Path(__file__).resolve().parents[1] / "app" / "meetings" / "mock"
BOTS = {"meet": GoogleMeetBot, "teams": TeamsBot, "zoom": ZoomBot}


class _Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_a: Any) -> None:
        pass

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        target = None
        for room in ("meet", "teams", "zoom"):
            if path.startswith(f"/mock/{room}/"):
                target = MOCK_DIR / f"{room}.html"
        if path.startswith("/mock/assets/"):
            target = MOCK_DIR / "assets" / path.rsplit("/", 1)[-1]
        if target is None or not target.is_file():
            self.send_error(404)
            return
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "text/html" if target.suffix == ".html" else "application/javascript")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class _Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        pass  # the browser closes keep-alive connections when a bot leaves


@pytest.fixture(scope="module")
def mock_base():
    srv = _Server(("127.0.0.1", 0), _Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


@pytest.fixture(scope="session")
def orb_dir(tmp_path_factory):
    """One orb clip for the whole run (it takes a few seconds to draw)."""
    from app.meetings.orb import orb_video_path
    d = tmp_path_factory.mktemp("orb")
    assert orb_video_path(d) is not None
    return d


class Recorder:
    def __init__(self) -> None:
        self.statuses: list[tuple[str, str]] = []
        self.chats: list[tuple[str, str]] = []
        self.speakers: list[tuple[str, float, float | None]] = []
        self.participants: list[list[str]] = []
        self.events: list[tuple[str, dict]] = []
        self.audio = 0

    def callbacks(self) -> BotCallbacks:
        return BotCallbacks(on_audio=lambda a: setattr(self, "audio", self.audio + a.size),
                            on_chat=lambda s, t: self.chats.append((s, t)),
                            on_status=lambda s, d: self.statuses.append((s, d)),
                            on_speaker=lambda n, s, e: self.speakers.append((n, s, e)),
                            on_participants=lambda names: self.participants.append(list(names)),
                            on_event=lambda k, d: self.events.append((k, d)))

    def kinds(self) -> list[str]:
        return [k for k, _ in self.events]


def make_bot(room: str, url: str, orb_dir: Path, tmp_path: Path, rec: Recorder, **opts: Any):
    defaults = dict(admission_timeout_s=20, alone_timeout_s=60, max_duration_s=600, network_grace_s=2.0,
                    rejoin_backoff_s=0.2, gone_grace_s=3.0, prejoin_timeout_s=20)
    defaults.update(opts)
    options = BotOptions(executable_path=BROWSER or "", data_dir=orb_dir, run_dir=tmp_path / "profiles", **defaults)
    return BOTS[room](url, "Lumi", rec.callbacks(), options=options)


async def until(pred, timeout: float = 20.0, step: float = 0.2):
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    last = None
    while loop.time() < end:
        last = pred()
        if asyncio.iscoroutine(last):
            last = await last
        if last:
            return last
        await asyncio.sleep(step)
    raise AssertionError(f"condition not met in {timeout}s (last={last!r})")


_NO_ARG = object()


async def mock(bot, expr: str, arg: Any = _NO_ARG):
    if arg is _NO_ARG:
        return await bot.page.evaluate(f"() => window.mock.{expr}")
    return await bot.page.evaluate(f"a => window.mock.{expr}", arg)


def room_url(base: str, room: str, query: str = "") -> str:
    path = {"meet": "/mock/meet/abc-defg-hij", "teams": "/mock/teams/l/meetup-join/19%3ameeting",
            "zoom": "/mock/zoom/j/123456789"}[room]
    return f"{base}{path}?{query}" if query else f"{base}{path}"


# ------------------------------------------------------------------------------------------- joining
@pytest.mark.parametrize("room", ["meet", "teams", "zoom"])
async def test_joins_as_lumi_with_orb_camera_chat_and_self_check(room, mock_base, orb_dir, tmp_path):
    rec = Recorder()
    q = "admit_ms=2500&chat_before=1" + ("&pwd=x" if room == "zoom" else "")
    bot = make_bot(room, room_url(mock_base, room, q), orb_dir, tmp_path, rec)
    await bot.start()
    try:
        assert bot.outcome == "joined"
        stats = await mock(bot, "stats()")
        assert stats["joinedName"] == "Lumi" and stats["cameraOnAtJoin"] is not False
        assert [s for s, _ in rec.statuses][:2] == ["launching", "joining"]
        assert ("waiting_admission", "Waiting for the host to let Lumi in") in rec.statuses
        assert rec.statuses[-1][0] == "in_meeting"
        assert "platform_changed" not in rec.kinds() and bot.missing_elements == []
        if room == "zoom":
            assert stats["audioJoined"]
        # camera: the violet orb from the fake camera, not the canvas fallback
        color = await until(lambda: mock(bot, "selfViewColor()"))
        assert color["width"] == 640 and color["height"] == 360
        assert color["b"] > 150 and color["b"] > color["g"] + 20 and color["r"] > color["g"]
        assert (await bot.diagnostics())["camera"] == "orb"
        # chat both ways; history from before the join is ignored
        await mock(bot, "postChat(a[0], a[1])", ["Priya", "Hello Lumi"])
        await until(lambda: ("Priya", "Hello Lumi") in rec.chats)
        assert not any("before the bot joined" in t for _, t in rec.chats)
        assert await bot.send_chat("Hi, I'm Lumi.\nSecond line")
        await until(lambda: mock(bot, "stats().chats.some(c => c.text.startsWith(\"Hi, I'm Lumi.\"))"))
        await asyncio.sleep(1.5)
        assert not any(t.startswith("Hi, I'm Lumi") for _, t in rec.chats)  # own messages are not echoed
        # participants (Lumi itself excluded)
        await until(lambda: rec.participants and rec.participants[-1] == ["Priya", "Sam"])
    finally:
        await bot.leave()
        assert await bot.wait_until_ended() == "Left the meeting"
    assert bot.outcome == ENDED


# ------------------------------------------------------------------------------------------- join outcomes
@pytest.mark.parametrize("room,query,outcome,words", [
    ("meet", "deny=1&admit_ms=1500", DECLINED, "denied"),
    ("teams", "deny=1&admit_ms=1500", DECLINED, "denied"),
    ("zoom", "deny=1&admit_ms=1500&pwd=x", DECLINED, "denied"),
    ("meet", "auth=1", AUTH_REQUIRED, "signed in"),
    ("teams", "auth=1", AUTH_REQUIRED, "signed in"),
    ("zoom", "auth=1&pwd=x", AUTH_REQUIRED, "signed in"),
    ("meet", "invalid=1", "failed:invalid_link", "link"),
    ("zoom", "invalid=1&pwd=x", "failed:invalid_link", "link"),
    ("teams", "ended_before=1", ENDED, "already ended"),
])
async def test_join_outcomes(room, query, outcome, words, mock_base, orb_dir, tmp_path):
    rec = Recorder()
    bot = make_bot(room, room_url(mock_base, room, query), orb_dir, tmp_path, rec)
    with pytest.raises(JoinError) as ei:
        await bot.start()
    assert ei.value.outcome == outcome and bot.outcome == outcome
    assert words in str(ei.value)
    assert ei.value.fallback == (outcome == AUTH_REQUIRED or outcome.startswith("failed:"))
    if outcome == DECLINED:
        assert any(s == "waiting_admission" for s, _ in rec.statuses)
    assert bot._context is None and not (tmp_path / "profiles").exists() or not any((tmp_path / "profiles").iterdir())


async def test_admission_timeout_is_a_technical_failure(mock_base, orb_dir, tmp_path):
    rec = Recorder()
    bot = make_bot("meet", room_url(mock_base, "meet", "admit_ms=60000"), orb_dir, tmp_path, rec, admission_timeout_s=3)
    with pytest.raises(JoinError) as ei:
        await bot.start()
    assert ei.value.outcome == "failed:admission_timeout" and ei.value.fallback
    assert "Nobody let Lumi in" in str(ei.value)


# ------------------------------------------------------------------------------------------- in the call
async def joined(room: str, mock_base: str, orb_dir: Path, tmp_path: Path, query: str = "", **opts: Any):
    rec = Recorder()
    q = "admit_ms=200" + (f"&{query}" if query else "") + ("&pwd=x" if room == "zoom" and "pwd=" not in query else "")
    bot = make_bot(room, room_url(mock_base, room, q), orb_dir, tmp_path, rec, **opts)
    await bot.start()
    return bot, rec


@pytest.mark.parametrize("room", ["meet", "teams", "zoom"])
async def test_removed_by_host(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path)
    await mock(bot, "remove()")
    reason = await asyncio.wait_for(bot.wait_until_ended(), 15)
    assert bot.outcome == REMOVED and "removed" in reason
    assert "removed" in rec.kinds()


@pytest.mark.parametrize("room", ["meet", "teams", "zoom"])
async def test_host_ends_the_call(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path)
    await mock(bot, "endCall()")
    reason = await asyncio.wait_for(bot.wait_until_ended(), 15)
    assert bot.outcome == ENDED and reason == "The meeting ended"


@pytest.mark.parametrize("room", ["meet", "teams", "zoom"])
async def test_host_mute_stops_speech(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path)
    try:
        assert await bot.speak(tone_wav(0.3)) > 0.2
        await mock(bot, "hostMute('Priya')")
        await until(lambda: "muted_by_host" in rec.kinds())
        assert bot.muted_by_host
        assert await bot.speak(tone_wav(0.3)) == 0.0
        await asyncio.sleep(1.5)
        assert rec.kinds().count("muted_by_host") == 1
    finally:
        await bot.leave()
        await bot.wait_until_ended()


async def test_zoom_muted_on_entry_counts_as_host_mute(mock_base, orb_dir, tmp_path):
    bot, rec = await joined("zoom", mock_base, orb_dir, tmp_path, "mute_on_entry=1")
    try:
        assert bot.muted_by_host and "muted_by_host" in rec.kinds()
        assert await bot.speak(tone_wav(0.2)) == 0.0
    finally:
        await bot.leave()
        await bot.wait_until_ended()


@pytest.mark.parametrize("room", ["meet", "teams"])
async def test_short_network_drop_recovers_without_rejoin(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path, network_grace_s=6)
    try:
        await mock(bot, "dropNetwork(a)", {"ms": 1500, "recover": True})
        await until(lambda: "network_lost" in rec.kinds())
        await asyncio.sleep(3)
        assert "rejoining" not in rec.kinds() and not bot._ended.is_set()
        await mock(bot, "postChat(a[0], a[1])", ["Sam", "still there?"])
        await until(lambda: ("Sam", "still there?") in rec.chats)
    finally:
        await bot.leave()
        await bot.wait_until_ended()


@pytest.mark.parametrize("room", ["meet", "teams", "zoom"])
async def test_lost_connection_rejoins(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path)
    try:
        await mock(bot, "dropNetwork(a)", {"ms": 500, "recover": False})
        await until(lambda: "rejoined" in rec.kinds(), timeout=30)
        assert ("rejoining", {"attempt": 1, "reason": "the connection to the call was lost"}) in rec.events
        assert bot.outcome == "joined" and bot.rejoins == 1
        assert (await mock(bot, "stats()"))["inCall"]
        # the meeting status is not touched while reconnecting (events only)
        assert [s for s, _ in rec.statuses].count("in_meeting") == 1
        await mock(bot, "postChat(a[0], a[1])", ["Priya", "welcome back"])
        await until(lambda: ("Priya", "welcome back") in rec.chats)
    finally:
        await bot.leave()
        await bot.wait_until_ended()


async def test_banner_that_never_clears_triggers_rejoin(mock_base, orb_dir, tmp_path):
    bot, rec = await joined("meet", mock_base, orb_dir, tmp_path, network_grace_s=2)
    try:
        await mock(bot, "dropNetwork(a)", {"ms": 600000, "recover": True})
        await until(lambda: "rejoined" in rec.kinds(), timeout=30)
        assert rec.events[rec.kinds().index("rejoining")][1]["reason"] == "the connection did not come back"
    finally:
        await bot.leave()
        await bot.wait_until_ended()


async def test_gives_up_after_three_rejoins(mock_base, orb_dir, tmp_path):
    bot, rec = await joined("meet", mock_base, orb_dir, tmp_path, "drop_after_ms=800")
    reason = await asyncio.wait_for(bot.wait_until_ended(), 60)
    attempts = [d["attempt"] for k, d in rec.events if k == "rejoining"]
    assert attempts == [1, 2, 3]
    assert bot.outcome == "failed:network" and "couldn't get back in" in reason


@pytest.mark.parametrize("room", ["meet", "zoom"])
async def test_leaves_when_alone(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path, alone_timeout_s=2)
    await until(lambda: rec.participants and rec.participants[-1] == ["Priya", "Sam"])
    await mock(bot, "setParticipants(a)", ["Priya"])
    await until(lambda: rec.participants[-1] == ["Priya"])
    await asyncio.sleep(3)
    assert not bot._ended.is_set()  # not alone yet
    await mock(bot, "setParticipants(a)", [])
    reason = await asyncio.wait_for(bot.wait_until_ended(), 15)
    assert rec.participants[-1] == []
    assert reason == "Everyone else left, so Lumi left too" and bot.outcome == ENDED


async def test_max_duration(mock_base, orb_dir, tmp_path):
    bot, rec = await joined("teams", mock_base, orb_dir, tmp_path, max_duration_s=3)
    reason = await asyncio.wait_for(bot.wait_until_ended(), 20)
    assert "maximum stay" in reason and bot.outcome == ENDED


@pytest.mark.parametrize("room", ["meet", "teams", "zoom"])
async def test_active_speaker_events(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path)
    try:
        await mock(bot, "setSpeaker(a)", "Priya")
        await until(lambda: ("Priya", ) == tuple(x[0] for x in rec.speakers[-1:]) and rec.speakers[-1][2] is None)
        await asyncio.sleep(0.8)
        await mock(bot, "setSpeaker(a)", "Sam")
        await until(lambda: any(n == "Sam" and e is None for n, _, e in rec.speakers))
        await mock(bot, "setSpeaker(a)", None)
        await until(lambda: any(n == "Sam" and e is not None for n, _, e in rec.speakers))
        priya = [x for x in rec.speakers if x[0] == "Priya"]
        assert priya[0][2] is None and priya[1][2] is not None
        assert priya[1][1] == priya[0][1] and priya[1][2] - priya[1][1] >= 0.5
        assert all(n != "Lumi" for n, _, _ in rec.speakers)
    finally:
        await bot.leave()
        await bot.wait_until_ended()


@pytest.mark.parametrize("room", ["meet", "teams", "zoom"])
async def test_screenshot_of_shared_screen(room, mock_base, orb_dir, tmp_path):
    bot, rec = await joined(room, mock_base, orb_dir, tmp_path)
    try:
        assert await bot.screenshot_shared_screen() is None
        await mock(bot, "share(true)")
        png = await bot.screenshot_shared_screen()
        assert png and png[:8] == b"\x89PNG\r\n\x1a\n"
        width, height = int.from_bytes(png[16:20], "big"), int.from_bytes(png[20:24], "big")
        assert 600 <= width <= 700 and 330 <= height <= 380  # the presented content only, not the page
        await until(lambda: rec.participants and rec.participants[-1] == ["Priya", "Sam"])  # not a person
        await mock(bot, "share(false)")
        assert await bot.screenshot_shared_screen() is None
    finally:
        await bot.leave()
        await bot.wait_until_ended()


@pytest.mark.parametrize("broken,missing", [("chat", ["chat"]),
                                            ("chat,participants", ["chat", "participants", "speaker"])])
async def test_self_check_reports_platform_change_once(broken, missing, mock_base, orb_dir, tmp_path):
    bot, rec = await joined("meet", mock_base, orb_dir, tmp_path, f"broken={broken}")
    try:
        await asyncio.sleep(1.0)
        changed = [d for k, d in rec.events if k == "platform_changed"]
        assert len(changed) == 1
        assert changed[0]["platform"] == "google_meet" and changed[0]["missing"] == missing
        assert changed[0]["selectors_version"] == bot.sel.version
        assert await bot.self_check() == missing
        assert not await bot.send_chat("hello")  # no chat box: reported, not crashed
    finally:
        await bot.leave()
        await bot.wait_until_ended()


# ------------------------------------------------------------------------------------------- zoom flows
async def test_zoom_join_from_browser_launcher_terms_and_not_started(mock_base, orb_dir, tmp_path):
    rec = Recorder()
    url = f"{mock_base}/mock/zoom/j/123456789?pwd=x&launcher=1&terms=1&not_started_ms=2500&admit_ms=1500"
    bot = make_bot("zoom", url, orb_dir, tmp_path, rec)
    await bot.start()
    try:
        stats = await mock(bot, "stats()")
        assert stats["termsAccepted"] and stats["audioJoined"] and stats["joinedName"] == "Lumi"
        assert ("waiting_admission", "Waiting for the host to start the meeting") in rec.statuses
        assert ("waiting_admission", "Waiting for the host to let Lumi in") in rec.statuses
    finally:
        await bot.leave()
        await bot.wait_until_ended()


async def test_zoom_passcode(mock_base, orb_dir, tmp_path):
    # the link carries the passcode but Zoom still asks for it: Lumi types it
    bot, rec = await joined("zoom", mock_base, orb_dir, tmp_path, "pwd=s3cret&need_pwd=s3cret&ask_pwd=1")
    assert (await mock(bot, "stats()"))["passcodeEntered"] == "s3cret"
    await bot.leave()
    await bot.wait_until_ended()
    # no passcode in the link
    rec = Recorder()
    bot = make_bot("zoom", f"{mock_base}/mock/zoom/j/123456789?need_pwd=s3cret", orb_dir, tmp_path, rec)
    with pytest.raises(JoinError) as ei:
        await bot.start()
    assert ei.value.outcome == "failed:passcode_required"
    # a wrong passcode
    bot = make_bot("zoom", f"{mock_base}/mock/zoom/j/123456789?pwd=nope&need_pwd=s3cret", orb_dir, tmp_path, Recorder())
    with pytest.raises(JoinError) as ei:
        await bot.start()
    assert ei.value.outcome == "failed:passcode_wrong"


async def test_zoom_hears_webaudio_playback_and_speaks(mock_base, orb_dir, tmp_path):
    bot, rec = await joined("zoom", mock_base, orb_dir, tmp_path, "audio_via=webaudio")
    peaks: list[float] = []
    bot.cb.on_audio = lambda a: peaks.append(float(abs(a).max()) if a.size else 0.0)
    try:
        await mock(bot, "say(a)", __import__("base64").b64encode(tone_wav(1.0)).decode())
        await until(lambda: peaks and max(peaks) > 0.1, timeout=10)
        assert (await bot.diagnostics())["outputTaps"] >= 1
        assert await bot.speak(tone_wav(0.5)) > 0.4
        await until(lambda: mock(bot, "stats().botAudioSeconds > 0.2"))
    finally:
        await bot.leave()
        await bot.wait_until_ended()
    assert bot._context is None  # the browser is closed after leaving


def tone_wav(seconds: float, freq: float = 440.0) -> bytes:
    import io
    import wave

    import numpy as np
    t = np.arange(int(16000 * seconds)) / 16000
    pcm = (0.5 * np.sin(2 * np.pi * freq * t) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(pcm)
    return buf.getvalue()


def test_detect_platform_zoom():
    assert detect_platform("https://zoom.us/j/123456789?pwd=abc") == "zoom"
    assert detect_platform("http://127.0.0.1:1/mock/zoom/j/123456789") == "mock_zoom"
    assert detect_platform("zoommtg://zoom.us/join?confno=123") == "unknown"


def test_mock_dir_has_all_rooms():
    for room in ("meet", "teams", "zoom"):
        assert (MOCK_DIR / f"{room}.html").is_file()

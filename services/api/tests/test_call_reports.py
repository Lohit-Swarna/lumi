"""Call reports (app/meetings/calltrace.py): what the bot saw while joining, with no personal content."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.meetings import BotCallbacks, JoinError, calltrace
from app.meetings.browser import BotOptions, BrowserMeetingBot
from app.meetings.calltrace import (CallTrace, browser_from_user_agent, clean_reason, redact_outline, scrub_id,
                                    scrub_label, url_shape)

PRIVATE = ["Sam Lee", "sam.lee@example.com", "abc-defg-hij", "Budget review Q3", "8551234567", "19:meeting_NjQ"]


@pytest.fixture(autouse=True)
def _fresh():
    calltrace.clear()
    yield
    calltrace.clear()


@pytest.mark.parametrize("raw,expected", [
    ("Ask to join", "ask to join"),
    ("Mute Sam Lee", "mute …"),
    ("Turn on microphone (ctrl + d)", "turn on microphone (… + …)"),
    ("Chat with everyone", "chat with everyone"),
    ("Budget review Q3 - 8551234567", ""),
    ("Remove sam.lee@example.com from the meeting", "remove from the meeting"),
    ("Join Audio by Computer", "join audio by computer"),
    ("", ""),
])
def test_scrub_label_keeps_only_ui_words(raw, expected):
    assert scrub_label(raw) == expected


def test_scrub_id_keeps_codes_not_data():
    assert scrub_id("prejoin-join-button") == "prejoin-join-button"
    assert scrub_id("footer__leave-btn preview-join-button a4cQT") == "footer__leave-btn preview-join-button"
    assert scrub_id("tile-19872334") == ""
    assert scrub_id("Sam") == ""


@pytest.mark.parametrize("url,host,path", [
    ("https://meet.google.com/abc-defg-hij?authuser=0&hl=en", "meet.google.com", "/*"),
    ("https://app.zoom.us/wc/join/8551234567?pwd=secret&uname=Lumi", "app.zoom.us", "/wc/join/*"),
    ("https://teams.microsoft.com/l/meetup-join/19%3ameeting_NjQ%40thread.v2/0?context=%7b%7d",
     "teams.microsoft.com", "/l/meetup-join/*/*"),
    ("http://127.0.0.1:8000/mock/meet?scenario=lobby", "test-room", "/*/meet"),
])
def test_url_shape_drops_codes_and_parameters(url, host, path):
    assert url_shape(url) == {"host": host, "path": path}


def test_clean_reason_cuts_links_to_their_host():
    msg = ('Could not open the meeting page: Page.goto: net::ERR_NAME_NOT_RESOLVED at '
           'https://app.zoom.us/wc/join/8551234567?pwd=secret\nCall log: navigating to ...')
    out = clean_reason(msg)
    assert "8551234567" not in out and "secret" not in out and "Call log" not in out
    assert "<link app.zoom.us/wc/join/*>" in out


def test_browser_from_user_agent():
    edge = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70"
    assert browser_from_user_agent(edge) == {"name": "Edge", "version": "131.0.2903.70"}
    assert browser_from_user_agent("x Chrome/131.0.6778.86 y")["name"] == "Chrome"


def test_outline_keeps_controls_and_drops_people():
    raw = {"lang": "en", "elements": 900, "controls": 5, "frames": 1, "items": [
        {"tag": "button", "label": "Ask to join", "text": "Ask to join", "visible": True},
        {"tag": "div", "role": "button", "label": "Pin Sam Lee", "tid": "tile-19872334", "visible": True},
        {"tag": "input", "placeholder": "Your name", "elid": "input-for-name", "visible": True},
        {"tag": "div", "role": "dialog", "text": "Budget review Q3 with sam.lee@example.com", "visible": True},
        {"tag": "iframe", "src_host": "www.google.com", "visible": True},
        {"tag": "a", "text": "abc-defg-hij", "visible": False},
    ]}
    out = redact_outline(raw)
    dumped = json.dumps(out)
    for p in PRIVATE:
        assert p not in dumped
    assert {"tag": "button", "label": "ask to join", "text": "ask to join", "visible": True} in out["items"]
    assert any(i.get("id") == "input-for-name" and i.get("placeholder") == "your name" for i in out["items"])
    assert any(i.get("frame_host") == "www.google.com" for i in out["items"])
    assert all(i["tag"] != "a" for i in out["items"])  # a link with nothing but a code in it tells us nothing


def test_trace_report_counts_without_names():
    tr = CallTrace("google_meet", "2027.01.02-1", "2026-12-24", ["join_button"])
    tr.link = url_shape("https://meet.google.com/abc-defg-hij")
    tr.saw_element("join_button", 1)
    tr.saw_element("join_button", 1)
    tr.saw_element("captions", None)
    tr.saw_cue("waiting", 0)
    tr.speaker("Sam Lee")
    tr.speaker("Sam Lee")
    tr.speaker("Priya")
    tr.participants(3)
    tr.participants(2)
    tr.count("chat_seen")
    tr.finish("failed:admission_timeout", "Nobody let Lumi in at https://meet.google.com/abc-defg-hij")
    rep = tr.report()
    assert rep["elements_found"]["join_button"]["selector"] == 1 and rep["elements_found"]["join_button"]["times"] == 2
    assert rep["elements_never_found"] == ["captions"]
    assert rep["counts"]["speakers"] == 2 and rep["counts"]["max_participants"] == 3
    assert rep["page_said"]["waiting"]["phrase"] == 0
    dumped = json.dumps(rep) + tr.summary()
    for p in PRIVATE + ["Priya"]:
        assert p not in dumped


# ---------------------------------------------------------------- the bot, with a fake page
class FakeLocator:
    def __init__(self, page: "FakePage", sel: str):
        self.page, self.sel = page, sel

    @property
    def first(self) -> "FakeLocator":
        return self

    async def is_visible(self) -> bool:
        return self.sel in self.page.visible

    async def count(self) -> int:
        return 1 if self.sel in self.page.visible else 0

    async def click(self, timeout: int = 0) -> None:
        self.page.clicked.append(self.sel)

    async def fill(self, text: str) -> None:
        self.page.filled.append(text)


class FakePage:
    def __init__(self, text: str = "", visible: set[str] | None = None, frames: bool = False):
        self.text, self.visible, self.frames = text, set(visible or ()), frames
        self.clicked: list[str] = []
        self.filled: list[str] = []
        self.url = "https://app.zoom.us/wc/join/8551234567?pwd=x"

    def locator(self, sel: str) -> FakeLocator:
        return FakeLocator(self, sel)

    def is_closed(self) -> bool:
        return False

    async def evaluate(self, js: str, arg=None):  # noqa: ANN001
        if "pageText" in js:
            return self.text
        if "querySelectorAll('iframe')" in js:
            return self.frames
        if "getElementsByTagName" in js:  # OUTLINE_JS
            return {"lang": "en", "elements": 10, "controls": 1, "frames": 1,
                    "items": [{"tag": "button", "label": "Sam's room", "visible": True}]}
        return None


class Bot(BrowserMeetingBot):
    platform = "zoom"
    selector_platform = "zoom"


def make_bot(page: FakePage) -> Bot:
    cb = BotCallbacks(on_audio=lambda a: None, on_chat=lambda s, t: None, on_status=lambda s, d: None)
    bot = Bot("https://app.zoom.us/wc/join/8551234567?pwd=secret", "Lumi", cb,
              options=BotOptions(prejoin_timeout_s=0.0, admission_timeout_s=0.0))
    bot.page = page
    return bot


async def test_lookups_record_which_selector_matched():
    bot = make_bot(FakePage(visible={"#input-for-name"}))
    assert await bot._first_visible(bot.sel.el("name_input")) is not None
    assert await bot._first_visible(bot.sel.el("captions")) is None
    rep = bot.trace.report()
    assert rep["elements_found"]["name_input"]["selector"] == 0
    assert "captions" in rep["elements_never_found"]
    assert rep["link"] == {"host": "app.zoom.us", "path": "/wc/join/*"}
    assert calltrace.recent()[-1] is bot.trace


async def test_robot_check_instead_of_join_screen_is_named():
    bot = make_bot(FakePage(text="please complete the security verification. i'm not a robot"))
    with pytest.raises(JoinError) as err:
        await bot.join()
    assert err.value.outcome == "failed:verification"
    assert "prove it isn't a robot" in str(err.value)
    assert "verification" in bot.trace.report()["page_said"]


async def test_robot_check_in_a_frame_is_named():
    bot = make_bot(FakePage(text="", frames=True))
    with pytest.raises(JoinError) as err:
        await bot.join()
    assert err.value.outcome == "failed:verification"


async def test_unknown_screen_keeps_the_old_outcome_and_an_outline():
    page = FakePage(text="welcome to something new")
    bot = make_bot(page)
    with pytest.raises(JoinError) as err:
        await bot.join()
    assert err.value.outcome == "failed:prejoin_not_found"
    await bot._capture_outline(err.value.outcome)
    rep = bot.trace.report()
    assert rep["page_outline_reason"] == "failed:prejoin_not_found"
    assert rep["page_outline"]["items"] == [{"tag": "button", "label": "… room", "visible": True}]


async def test_join_steps_are_in_the_timeline():
    page = FakePage(text="please wait, the meeting host will let you in soon",
                    visible={"#input-for-name", "button.preview-join-button"})
    bot = make_bot(page)
    with pytest.raises(JoinError) as err:
        await bot.join()
    assert err.value.outcome == "failed:admission_timeout"
    steps = [e["step"] for e in bot.trace.report()["timeline"]]
    assert steps[:3] == ["join_screen", "name_entered", "join_clicked"]
    assert bot.trace.report()["clicks"]["join_button"] == {"ok": 1, "failed": 0}
    assert page.filled == ["Lumi"]


def test_save_call_report_endpoint(services, tmp_path):
    tr = calltrace.start_trace("teams", "v", "c")
    tr.finish("joined", "")
    with TestClient(create_app(services=services)) as c:
        got = c.get("/api/diagnostics/call-reports").json()
        assert got["calls"][0]["platform"] == "teams"
        r = c.post("/api/diagnostics/call-reports/save", json={"app_version": "0.1.0"}).json()
    path = tmp_path / "call-reports" / r["file"]
    assert path.is_file() and r["calls"] == 1
    data = json.loads(path.read_text())
    assert data["app"] == {"version": "0.1.0", "engine_version": data["app"]["engine_version"]}
    assert data["calls"][0]["outcome"] == "joined"

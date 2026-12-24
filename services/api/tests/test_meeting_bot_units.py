"""v4 meeting bot: units that need no browser (links, selectors, outcomes, callbacks, settings, orb clip)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from app.meetings import (AUTH_REQUIRED, PLATFORMS, BotCallbacks, BotOptions, JoinError, bot_options, build_bot,
                          detect_platform, failed, is_fallback_outcome, parse_zoom_link)
from app.meetings.browser import chromium_args, find_system_browser
from app.meetings.orb import (FPS, HEIGHT, SECONDS, WIDTH, orb_video_path, read_y4m_header, render_frame, rgb_to_i420,
                              write_orb_y4m)
from app.meetings.selectors import DIR as SELECTOR_DIR
from app.meetings.selectors import SELF_CHECK_GROUPS, load_selectors, validate
from app.meetings.zoom import ZoomBot


# ------------------------------------------------------------------------------------------- links
@pytest.mark.parametrize("url,mid,pwd,web", [
    ("https://zoom.us/j/123456789?pwd=abc", "123456789", "abc", "https://app.zoom.us/wc/join/123456789?pwd=abc"),
    ("us02web.zoom.us/j/12345678901?pwd=x&uname=Bob", "12345678901", "x",
     "https://app.zoom.us/wc/join/12345678901?pwd=x"),
    ("https://acme.zoom.us/w/98765432101?tk=t1&pwd=p", "98765432101", "p",
     "https://app.zoom.us/wc/join/98765432101?pwd=p&tk=t1"),
    ("https://zoom.us/s/123456789", "123456789", "", "https://app.zoom.us/wc/join/123456789"),
    ("https://app.zoom.us/wc/join/123456789?pwd=q", "123456789", "q", "https://app.zoom.us/wc/join/123456789?pwd=q"),
    ("https://zoom.us/wc/123456789/join?pwd=z", "123456789", "z", "https://app.zoom.us/wc/join/123456789?pwd=z"),
    ("https://zoom.us/j/123 456 7890", "1234567890", "", "https://app.zoom.us/wc/join/1234567890"),
])
def test_parse_zoom_links(url, mid, pwd, web):
    link = parse_zoom_link(url)
    assert (link.meeting_id, link.pwd) == (mid, pwd)
    assert sorted(link.web_client_url.split("?")[-1].split("&")) == sorted(web.split("?")[-1].split("&"))
    assert link.web_client_url.split("?")[0] == web.split("?")[0]
    assert "uname" not in link.web_client_url  # the display name is always Lumi


def test_zoom_personal_link_and_unsupported_links():
    link = parse_zoom_link("https://acme.zoom.us/my/jane.doe")
    assert link.personal and link.web_client_url == "https://acme.zoom.us/my/jane.doe"
    with pytest.raises(ValueError, match="zoommtg"):
        parse_zoom_link("zoommtg://zoom.us/join?action=join&confno=123456789&pwd=x")
    with pytest.raises(ValueError):
        parse_zoom_link("https://example.com/j/123456789")
    with pytest.raises(ValueError):
        parse_zoom_link("https://zoom.us/profile")


def test_mock_zoom_link_keeps_scenario_parameters():
    link = parse_zoom_link("http://127.0.0.1:8000/mock/zoom/j/123456789?pwd=x&admit_ms=10")
    assert link.web_client_url == "http://127.0.0.1:8000/mock/zoom/wc/join/123456789?pwd=x&admit_ms=10"


@pytest.mark.parametrize("url,platform", [
    ("https://zoom.us/j/123456789?pwd=abc", "zoom"),
    ("https://acme.zoom.us/j/123456789", "zoom"),
    ("zoom.us/j/123456789", "zoom"),
    ("https://app.zoom.us/wc/join/123456789", "zoom"),
    ("https://acme.zoomgov.com/j/123456789", "zoom"),
    ("zoommtg://zoom.us/join?confno=123", "unknown"),
    ("https://zoom.us/pricing", "unknown"),
    ("https://notzoom.us.example.com/j/1", "unknown"),
    ("https://meet.google.com/abc-defg-hij", "google_meet"),
    ("https://teams.microsoft.com/l/meetup-join/19%3a", "teams"),
    ("http://127.0.0.1/mock/zoom/j/123456789", "mock_zoom"),
    ("http://127.0.0.1/mock/teams/x", "mock_teams"),
    ("http://127.0.0.1/mock/meet/x", "mock_meet"),
])
def test_detect_platform(url, platform):
    assert detect_platform(url) == platform


def test_companion_sends_lumi_as_participant_to_zoom():
    from app.companion.service import BOT_PLATFORMS, resolve_join_mode
    assert "zoom" in BOT_PLATFORMS
    assert resolve_join_mode("auto", "https://zoom.us/j/123456789?pwd=x") == "participant_bot"
    assert resolve_join_mode("auto", "zoommtg://zoom.us/join?confno=1") == "listen_local"


# ------------------------------------------------------------------------------------------- selectors
@pytest.mark.parametrize("platform", ["google_meet", "teams", "zoom"])
def test_selector_files_are_versioned_and_complete(platform):
    s = load_selectors(platform)
    assert s.platform == platform and s.version and s.checked == "2026-12-24"
    for group in SELF_CHECK_GROUPS:
        assert s.self_check[group]
    for key in ("name_input", "join_button", "leave_button", "chat_toggle", "chat_input", "participants_toggle",
                "participant_tile", "popup_dismiss", "mic_off_button", "camera_off_button"):
        assert len(s.el(key)) >= 1, key
    for key in ("leave_button", "chat_input", "join_button", "name_input"):
        assert len(s.el(key)) >= 3, f"{key} needs fallbacks"
    for key in ("waiting", "declined", "auth_required", "removed", "ended", "network_lost", "muted_by_host"):
        assert s.text(key), key
    assert s.chat["message"] and s.speaker["tile"] or s.speaker["active_name"]
    assert s.screen_share["selectors"] or s.screen_share["label_patterns"]
    # aria/role/data-tid/id selectors come before obfuscated class names
    first = s.el("leave_button")[0]
    assert any(tok in first for tok in ("aria-label", "data-tid", "#", "footer__leave-btn"))


def test_selectors_have_other_languages():
    meet = load_selectors("google_meet")
    assert any("Anruf verlassen" in x for x in meet.el("leave_button"))
    assert any("Quitter" in x for x in meet.el("leave_button"))
    teams = load_selectors("teams")
    assert any("Verlassen" in x for x in teams.el("leave_button"))
    assert len(load_selectors("zoom").text("removed")) >= 4


def test_mock_platforms_use_the_real_selectors():
    assert load_selectors("mock_meet") is load_selectors("google_meet")
    assert load_selectors("mock_zoom").platform == "zoom"
    assert PLATFORMS["zoom"] is ZoomBot and PLATFORMS["mock_zoom"] is ZoomBot


def test_selector_validation_catches_broken_files():
    data = json.loads((SELECTOR_DIR / "teams.json").read_text())
    validate(data)
    bad = dict(data, self_check={**data["self_check"], "chat": ["no_such_element"]})
    with pytest.raises(ValueError, match="unknown element"):
        validate(bad)
    with pytest.raises(ValueError, match="lacks"):
        validate({k: v for k, v in data.items() if k != "version"})
    with pytest.raises(ValueError):
        load_selectors("webex")


# ------------------------------------------------------------------------------------------- outcomes, callbacks
def test_outcomes_and_join_error():
    assert failed("Admission timeout!") == "failed:admission_timeout"
    assert is_fallback_outcome("failed:network") and is_fallback_outcome(AUTH_REQUIRED)
    assert not is_fallback_outcome("declined") and not is_fallback_outcome("removed")
    e = JoinError("x")
    assert e.outcome == "failed:unknown" and e.fallback  # old code raising a plain JoinError
    assert not JoinError("no", "declined").fallback


def test_bot_callbacks_are_backwards_compatible():
    cb = BotCallbacks(on_audio=lambda a: None, on_chat=lambda s, t: None, on_status=lambda s, d: None)
    assert cb.on_speaker("Priya", 1.0, None) is None
    assert cb.on_participants(["Priya"]) is None
    assert cb.on_event("muted_by_host", {}) is None
    cb2 = BotCallbacks(lambda a: None, lambda s, t: None, lambda s, d: None)  # positional, as before
    assert cb2.on_event("x", {}) is None


async def test_base_bot_has_no_screen_by_default():
    from tests.fakes import FakeBot
    bot = FakeBot("fake", "u", "Lumi", BotCallbacks(lambda a: None, lambda s, t: None, lambda s, d: None))
    assert await bot.screenshot_shared_screen() is None


# ------------------------------------------------------------------------------------------- settings, launch
def test_bot_runtime_settings_section(services):
    rt = services.runtime.current()
    assert rt.bot.admission_timeout_s == 600 and rt.bot.max_duration_h == 8 and rt.bot.headless is True
    assert rt.bot.alone_timeout_s == services.settings.leave_when_alone_s
    updated = services.runtime.update({"bot": {"admission_timeout_s": 120, "max_duration_h": 1.5}})
    assert updated.bot.admission_timeout_s == 120 and updated.bot.max_duration_h == 1.5
    with pytest.raises(Exception):
        services.runtime.update({"bot": {"admission_timeout_s": 1}})


def test_build_bot_uses_bot_settings(services, tmp_path):
    services.settings.data_dir = tmp_path
    services.runtime.update({"bot": {"admission_timeout_s": 90, "alone_timeout_s": 30, "max_duration_h": 2,
                                     "headless": False}})
    cb = BotCallbacks(lambda a: None, lambda s, t: None, lambda s, d: None)
    bot = build_bot("zoom", "https://zoom.us/j/123456789?pwd=x", "Lumi", cb, services.settings,
                    bot=services.runtime.current().bot)
    assert isinstance(bot, ZoomBot) and bot.meeting_url() == "https://app.zoom.us/wc/join/123456789?pwd=x"
    o = bot.opts
    assert (o.admission_timeout_s, o.alone_timeout_s, o.max_duration_s, o.headless) == (90, 30, 7200, False)
    assert o.data_dir == tmp_path and o.run_dir == tmp_path / "bot" / "profiles"
    legacy = build_bot("google_meet", "https://meet.google.com/abc-defg-hij", "Lumi", cb, services.settings)
    assert legacy.opts.admission_timeout_s == services.settings.join_timeout_s
    opts = bot_options(services.settings, None, "teams")
    assert opts.profile_dir is not None and opts.profile_dir.name == "teams"


def test_chromium_args():
    args = chromium_args(video_file=Path("/x/orb.y4m"), headless=True)
    assert "--headless=new" in args and "--use-file-for-fake-video-capture=/x/orb.y4m" in args
    assert "--use-fake-device-for-media-stream" in args and "--autoplay-policy=no-user-gesture-required" in args
    assert "--no-first-run" in args
    assert "--headless=new" not in chromium_args(headless=False)
    assert isinstance(find_system_browser(), str)


def test_bot_options_defaults_match_contract():
    o = BotOptions()
    assert (o.admission_timeout_s, o.alone_timeout_s, o.max_duration_s) == (600, 120, 8 * 3600)
    assert (o.rejoin_limit, o.rejoin_window_s, o.headless) == (3, 300, True)


# ------------------------------------------------------------------------------------------- orb clip
def test_orb_frame_is_a_violet_orb_on_dark():
    f = render_frame(0, 75)
    assert f.shape == (HEIGHT, WIDTH, 3)
    centre = f[HEIGHT // 2 - 40, WIDTH // 2]  # above the eyes
    corner = f[5, 5]
    assert centre[2] > 180 and centre[2] > centre[1] and centre[0] > centre[1]  # violet
    assert corner.max() < 60  # dark background
    assert not np.allclose(render_frame(0, 75), render_frame(30, 75))  # it moves
    assert np.allclose(render_frame(0, 75), render_frame(75, 75), atol=1e-3)  # seamless loop


def test_rgb_to_i420_sizes_and_colours():
    white = np.full((4, 4, 3), 255, np.float32)
    data = rgb_to_i420(white)
    assert len(data) == 16 + 4 + 4 and data[0] == 255 and abs(data[16] - 128) <= 1
    violet = np.zeros((2, 2, 3), np.float32) + np.array([167, 139, 250], np.float32)
    y, u, v = rgb_to_i420(violet)[0], rgb_to_i420(violet)[4], rgb_to_i420(violet)[5]
    assert u > 128 and 100 < y < 200 and v > 128  # blue-ish and red-ish: violet


def test_write_and_cache_orb_y4m(tmp_path):
    small = write_orb_y4m(tmp_path / "small.y4m", width=64, height=36, fps=5, seconds=1)
    header = read_y4m_header(small)
    assert header["W"] == "64" and header["H"] == "36" and header["F"] == "5:1" and header["C"] == "420jpeg"
    raw = small.read_bytes()
    assert raw.count(b"FRAME\n") == 5
    assert len(raw) == len(raw.split(b"\n", 1)[0]) + 1 + 5 * (6 + 64 * 36 * 3 // 2)
    with pytest.raises(ValueError):
        write_orb_y4m(tmp_path / "odd.y4m", width=63, height=36)

    path = orb_video_path(tmp_path)
    assert path is not None and path.parent == tmp_path / "bot"
    h = read_y4m_header(path)
    assert (h["W"], h["H"], h["F"]) == (str(WIDTH), str(HEIGHT), f"{FPS}:1")
    assert path.read_bytes().count(b"FRAME\n") == FPS * SECONDS
    mtime = path.stat().st_mtime_ns
    assert orb_video_path(tmp_path) == path and path.stat().st_mtime_ns == mtime  # cached
    path.write_bytes(b"broken")
    assert orb_video_path(tmp_path).stat().st_size > 1_000_000  # regenerated


def test_orb_path_unwritable_returns_none(tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    assert orb_video_path(blocker) is None  # data dir is a file: no clip, the canvas avatar is used


# ------------------------------------------------------------------------------------------- session wiring
def test_session_builds_the_bot_with_runtime_bot_settings_and_v4_callbacks(services, tmp_path):
    from app.services.session import MeetingSession
    services.settings.data_dir = tmp_path
    services.runtime.update({"bot": {"admission_timeout_s": 77, "alone_timeout_s": 9}})
    m = services.db.create_meeting(url="https://zoom.us/j/123456789?pwd=x", platform="zoom", mode="bot",
                                   bot_name="Lumi")
    s = MeetingSession(m.id, services)
    cb = s._callbacks() if hasattr(s, "_callbacks") else BotCallbacks(lambda a: None, lambda s_, t: None,
                                                                         lambda s_, d: None)
    made = s._bot_factory("zoom", m.url, "Lumi", cb)
    assert isinstance(made, ZoomBot)
    assert made.opts.admission_timeout_s == 77 and made.opts.alone_timeout_s == 9
    # the session listens to the v4 callbacks (not the no-op defaults)
    from app.meetings.base import _noop
    assert cb.on_speaker is not _noop and cb.on_participants is not _noop and cb.on_event is not _noop

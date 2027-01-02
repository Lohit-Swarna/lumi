"""End-to-end: a real Chromium bot joins the bundled mock meetings and runs the whole pipeline.

Exercises the actual Google Meet / Teams drivers (join flow, admission, chat read/write), the
injected WebRTC audio tap, voice activity detection, the agent with search, and speech output
through the synthetic microphone. Models are faked (no weights needed).
"""
from __future__ import annotations

import socket
import threading
import time

import httpx
import pytest
import uvicorn

from app.main import create_app

from .conftest import chromium_path

pytestmark = pytest.mark.browser
BROWSER = chromium_path()
if BROWSER is None:
    pytest.skip("no Chromium available (set MA_BROWSER_EXECUTABLE or run `playwright install chromium`)",
                allow_module_level=True)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


_ORB_CACHE: dict[str, object] = {}


def seed_orb(data_dir) -> None:
    """Lumi's camera clip takes seconds to draw: draw it once per run and copy it into each data dir."""
    import shutil
    import tempfile
    from pathlib import Path

    from app.meetings.orb import orb_video_path
    if "path" not in _ORB_CACHE:
        _ORB_CACHE["path"] = orb_video_path(Path(tempfile.mkdtemp(prefix="lumi-orb-")))
    src = _ORB_CACHE["path"]
    dest = Path(data_dir) / "bot" / src.name
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


@pytest.fixture
def server(services):
    seed_orb(services.settings.data_dir)
    port = free_port()
    services.settings.public_base_url = f"http://127.0.0.1:{port}"
    services.settings.browser_executable = BROWSER or ""
    services.settings.join_timeout_s = 30
    app = create_app(services=services)
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", lifespan="on")
    srv = uvicorn.Server(config)
    t = threading.Thread(target=srv.run, daemon=True)
    t.start()
    base = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            httpx.get(base + "/api/health", timeout=1)
            break
        except httpx.HTTPError:
            time.sleep(0.1)
    yield base, app
    srv.should_exit = True
    t.join(timeout=30)


def wait(pred, timeout=40.0, step=0.25):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        last = pred()
        if last:
            return last
        time.sleep(step)
    raise AssertionError(f"condition not met in {timeout}s (last={last!r})")


def page_stats(app, mid):
    import asyncio
    session = app.state.manager.sessions[mid]
    fut = asyncio.run_coroutine_threadsafe(session.bot.page.evaluate("() => window.mock.stats()"), _loop(app))
    return fut.result(10)


def _loop(app):
    return app.state._loop


@pytest.mark.parametrize("platform", ["meet", "teams"])
def test_bot_joins_listens_answers_and_speaks(server, platform):
    base, app = server
    c = httpx.Client(base_url=base, timeout=30)
    assert c.put("/api/settings", json={"assistant": {"voice_replies": True}}).status_code == 200  # opt in to speech
    meeting = c.post("/api/meetings/test", params={"platform": platform, "bot_name": "Lumi"}).json()
    mid = meeting["id"]

    def detail():
        return c.get(f"/api/meetings/{mid}").json()

    wait(lambda: detail()["meeting"]["status"] == "in_meeting" or detail()["meeting"]["status"] == "failed")
    d = detail()
    assert d["meeting"]["status"] == "in_meeting", d["meeting"]["status_detail"]

    # grab the server's event loop to inspect the mock page from the test thread
    import asyncio
    session = app.state.manager.sessions[mid]
    loop = session._tasks and next(iter(session._tasks)).get_loop()
    app.state._loop = loop

    stats = wait(lambda: (s := page_stats(app, mid)) and s["joinedName"] == "Lumi" and s)
    wait(lambda: any("Hi, I'm Lumi" in m["text"] for m in page_stats(app, mid)["chats"]))  # greeting in chat

    # a participant speaks; the bot hears it through the WebRTC tap
    r = c.post(f"/api/meetings/{mid}/simulate", json={"say": "Hey Lumi, what is the capital of France?"})
    assert r.status_code == 200, r.text
    d = wait(lambda: (x := detail())["interactions"] and x)
    it = d["interactions"][0]
    assert it["question"].startswith("what is the capital of France")
    assert it["used_search"] and it["sources"][0]["url"] == "https://example.org/paris"
    assert d["diagnostics"]["bot"]["remoteTracks"] >= 1 and d["diagnostics"]["audio_seconds"] > 1

    # the answer shows up in the meeting chat with its sources, and the bot spoke into its mic
    stats = wait(lambda: (s := page_stats(app, mid)) and any("Sources:" in m["text"] for m in s["chats"]) and s)
    answer_msg = next(m for m in stats["chats"] if "Sources:" in m["text"])
    assert "https://example.org/paris" in answer_msg["text"]
    stats = wait(lambda: (s := page_stats(app, mid)) and s["botAudioSeconds"] > 0.3 and s)
    assert stats["botAudioPeak"] > 0.05

    # chat commands from a participant
    c.post(f"/api/meetings/{mid}/simulate", json={"chat": "/summary", "sender": "Priya"})
    wait(lambda: any(m["text"].startswith(("Notes so far", "There are no notes yet")) for m in page_stats(app, mid)["chats"]))
    seg_sources = {s["source"] for s in detail()["segments"]}
    assert {"audio", "chat", "assistant"} <= seg_sources

    # the host ends the call: the bot notices, leaves and writes the summary
    asyncio.run_coroutine_threadsafe(session.bot.page.evaluate("() => window.mock.endCall()"), loop).result(10)
    m = wait(lambda: (x := detail()["meeting"])["status"] == "ended" and x, timeout=60)
    assert m["summary"] and m["summary"]["title"]
    assert "ended" in m["status_detail"].lower() or "left" in m["status_detail"].lower()


def test_denied_join_is_reported(server):
    base, app = server
    c = httpx.Client(base_url=base, timeout=30)
    url = base + "/mock/meet/room1?deny=1"
    mid = c.post("/api/meetings", json={"url": url, "platform": "mock_meet"}).json()["id"]
    # v4: the host said no -> the meeting ends (no fallback to local listening), with a clear reason
    m = wait(lambda: (x := c.get(f"/api/meetings/{mid}").json()["meeting"])["status"] == "ended" and x)
    assert "denied" in m["status_detail"]


def test_chat_history_before_join_is_ignored_and_stop_works(server):
    base, app = server
    c = httpx.Client(base_url=base, timeout=30)
    url = base + "/mock/meet/room2?chat_before=1&admit_ms=200"
    mid = c.post("/api/meetings", json={"url": url, "platform": "mock_meet"}).json()["id"]
    wait(lambda: c.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    time.sleep(3)
    segs = c.get(f"/api/meetings/{mid}").json()["segments"]
    assert not any("before the bot joined" in s["text"] for s in segs)
    assert c.post(f"/api/meetings/{mid}/stop").status_code == 200
    wait(lambda: c.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "ended", timeout=60)

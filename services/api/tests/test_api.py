import asyncio

import pytest
from fastapi.testclient import TestClient

from app.main import create_app

from .fakes import FakeBot, factory

MEET = "https://meet.google.com/abc-defg-hij"


@pytest.fixture
def client(services):
    FakeBot.instances.clear()
    app = create_app(services=services, bot_factory=factory())
    with TestClient(app) as c:
        yield c


async def wait_for(pred, timeout=5.0):
    end = asyncio.get_event_loop().time() + timeout
    while asyncio.get_event_loop().time() < end:
        if pred():
            return True
        await asyncio.sleep(0.02)
    return False


def poll(pred, timeout=5.0):
    import time
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.02)
    return False


def test_health_and_config(client):
    h = client.get("/api/health").json()
    assert h["ok"] and h["llm"]["backend"] == "fake" and h["stt"]["backend"] == "fake"
    assert client.get("/api/config").json()["default_bot_name"] == "Lumi"


def test_detect_platform(client):
    assert client.get("/api/meetings/detect", params={"url": "abc-defg-hij"}).json() == {
        "url": MEET, "platform": "google_meet"}
    r = client.get("/api/meetings/detect", params={"url": "https://teams.microsoft.com/l/meetup-join/19%3a"}).json()
    assert r["platform"] == "teams"
    assert client.post("/api/meetings", json={"url": "https://example.webex.com/meet/someone"}).status_code == 422
    assert client.get("/api/meetings/detect", params={"url": "https://zoom.us/j/123456789?pwd=x"}).json()["platform"] == "zoom"


def test_full_meeting_lifecycle_voice_and_chat(client, services):
    services.stt.push("Good morning everyone, let's start.")
    services.stt.push("Hey Lumi, what is the capital of France?")
    r = client.post("/api/meetings", json={"url": MEET, "bot_name": "Lumi", "translate_to": "es",
                                                "voice_replies": True})  # spoken answers are opt-in
    assert r.status_code == 201
    mid = r.json()["id"]
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    bot = FakeBot.instances[-1]
    assert bot.chat and "Hi, I'm Lumi" in bot.chat[0]  # greeting with usage help

    portal = client.portal  # run coroutines on the app's event loop
    portal.call(bot.say_something)
    portal.call(bot.say_something)
    assert poll(lambda: len(client.get(f"/api/meetings/{mid}").json()["interactions"]) == 1)
    detail = client.get(f"/api/meetings/{mid}").json()
    it = detail["interactions"][0]
    assert it["channel"] == "voice" and it["used_search"] and it["sources"][0]["domain"] == "example.org"
    assert any("Sources:" in c and "https://example.org/paris" in c for c in bot.chat)
    assert len(bot.spoken) >= 2  # "Let me look that up." + the answer
    texts = [s["text"] for s in detail["segments"]]
    assert "Good morning everyone, let's start." in texts
    assert poll(lambda: any(s["translation"].startswith("[es]") for s in client.get(f"/api/meetings/{mid}").json()["segments"]))

    # chat command
    portal.call(bot.chat_from, "Priya", "/search SearXNG json api")
    assert poll(lambda: len(client.get(f"/api/meetings/{mid}").json()["interactions"]) == 2)
    portal.call(bot.chat_from, "Priya", "/summary")
    assert poll(lambda: any(c.startswith("Recap so far") for c in bot.chat))

    # dashboard question, private (not broadcast into the meeting)
    n_chat = len(bot.chat)
    a = client.post(f"/api/meetings/{mid}/ask", json={"question": "who spoke first?"}).json()
    assert a["answer"] and len(bot.chat) == n_chat

    assert client.post(f"/api/meetings/{mid}/stop").json() == {"stopping": True}
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "ended")
    m = client.get(f"/api/meetings/{mid}").json()["meeting"]
    assert m["summary"]["title"] and m["ended_at"]

    md = client.get(f"/api/meetings/{mid}/export", params={"format": "md"})
    assert md.status_code == 200 and "## Transcript" in md.text and "https://example.org/paris" in md.text
    assert client.get(f"/api/meetings/{mid}/export", params={"format": "srt"}).text.startswith("1\n")
    assert client.get(f"/api/meetings/{mid}/export", params={"format": "json"}).json()["meeting"]["id"] == mid

    # questions about a finished meeting still work, from the stored transcript
    a = client.post(f"/api/meetings/{mid}/ask", json={"question": "what did we talk about?"})
    assert a.status_code == 200 and a.json()["answer"]
    assert client.delete(f"/api/meetings/{mid}").json() == {"deleted": True}
    assert client.get(f"/api/meetings/{mid}").status_code == 404


def test_wake_word_then_question_in_next_utterance(client, services):
    services.stt.push("Hey Lumi")
    services.stt.push("what's the weather like today?")
    mid = client.post("/api/meetings", json={"url": MEET, "voice_replies": False, "chat_replies": True}).json()["id"]
    assert poll(lambda: FakeBot.instances and client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    bot = FakeBot.instances[-1]
    client.portal.call(bot.say_something)
    client.portal.call(bot.say_something)
    assert poll(lambda: len(client.get(f"/api/meetings/{mid}").json()["interactions"]) == 1)
    assert bot.spoken == []  # voice replies off
    client.post(f"/api/meetings/{mid}/stop")


def test_not_addressed_means_no_answer(client, services):
    services.stt.push("Lumi is a nice name for a product.")
    mid = client.post("/api/meetings", json={"url": MEET}).json()["id"]
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    bot = FakeBot.instances[-1]
    client.portal.call(bot.say_something)
    assert poll(lambda: len(client.get(f"/api/meetings/{mid}").json()["segments"]) == 1)
    assert client.get(f"/api/meetings/{mid}").json()["interactions"] == []
    client.post(f"/api/meetings/{mid}/stop")


def test_join_failure_is_reported(services):
    app = create_app(services=services, bot_factory=factory(fail="The host denied the bot's request to join"))
    with TestClient(app) as c:
        mid = c.post("/api/meetings", json={"url": MEET}).json()["id"]
        assert poll(lambda: c.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "failed")
        assert "denied" in c.get(f"/api/meetings/{mid}").json()["meeting"]["status_detail"]


def test_capacity_limit(services):
    services.settings.max_concurrent_bots = 1
    app = create_app(services=services, bot_factory=factory())
    with TestClient(app) as c:
        assert c.post("/api/meetings", json={"url": MEET}).status_code == 201
        assert c.post("/api/meetings", json={"url": MEET}).status_code == 429


def test_playground_endpoints(client):
    r = client.post("/api/assistant/ask", json={"question": "What is the capital of France?"}).json()
    assert r["used_search"] and r["sources"]
    assert client.post("/api/assistant/translate", json={"text": "hello", "target": "fr"}).json()["translation"] == "[fr] hello"
    wav = client.post("/api/assistant/speak", json={"text": "hello"})
    assert wav.headers["content-type"] == "audio/wav" and wav.content[:4] == b"RIFF"
    services_stt = client.app.state.services.stt
    services_stt.push("transcribed words")
    t = client.post("/api/assistant/transcribe", files={"file": ("a.wav", wav.content, "audio/wav")}).json()
    assert t["text"] == "transcribed words"


def test_websocket_streams_events(client):
    with client.websocket_connect("/api/ws?meeting=*") as ws:
        mid = client.post("/api/meetings", json={"url": MEET}).json()["id"]
        ev = ws.receive_json()
        assert ev["type"] == "status" and ev["meeting_id"] == mid
    client.post(f"/api/meetings/{mid}/stop")


def test_api_token(services):
    services.settings.api_token = "s3cret"
    app = create_app(services=services, bot_factory=factory())
    with TestClient(app) as c:
        assert c.get("/api/meetings").status_code == 401
        assert c.get("/api/meetings", headers={"Authorization": "Bearer s3cret"}).status_code == 200
        assert c.get("/api/meetings?token=s3cret").status_code == 200
        with pytest.raises(Exception):
            with c.websocket_connect("/api/ws") as ws:
                ws.receive_json()

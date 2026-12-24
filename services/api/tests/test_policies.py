"""Response policies: auto, suggest (approve / dismiss) and silent."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app

from .fakes import FakeBot, factory
from .test_api import MEET, poll


@pytest.fixture
def client(services):
    FakeBot.instances.clear()
    app = create_app(services=services, bot_factory=factory())
    with TestClient(app) as c:
        yield c


def start(client, **kw):
    r = client.post("/api/meetings", json={"url": MEET, **kw})
    assert r.status_code == 201, r.text
    mid = r.json()["id"]
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "in_meeting")
    return mid, FakeBot.instances[-1]


def detail(client, mid):
    return client.get(f"/api/meetings/{mid}").json()


def test_suggest_policy_waits_for_approval(client, services):
    services.stt.push("Hey Lumi, what is the capital of France?")
    mid, bot = start(client, response_policy="suggest")
    m = detail(client, mid)["meeting"]
    assert m["response_policy"] == "suggest" and m["mode"] == "bot" and m["participants"] == []
    greeting = list(bot.chat)  # a visible bot still introduces itself as an AI assistant
    assert len(greeting) == 1 and "AI assistant" in greeting[0]
    with client.websocket_connect(f"/api/ws?meeting={mid}") as ws:
        client.portal.call(bot.say_something)
        ev = ws.receive_json()
        while ev["type"] != "suggestion":
            ev = ws.receive_json()
        it = ev["data"]
        assert it["status"] == "suggested" and it["grounded"] and it["sources"][0]["score"] > 0
    assert bot.chat == greeting and bot.spoken == []  # nothing reached the meeting yet
    assert not any(s["source"] == "assistant" for s in detail(client, mid)["segments"])

    r = client.post(f"/api/meetings/{mid}/interactions/{it['id']}/approve", json={"chat": True, "voice": True})
    assert r.status_code == 200 and r.json()["status"] == "approved"
    assert any("Sources:" in c and "example.org/paris" in c for c in bot.chat) and len(bot.spoken) == 1
    assert any(s["source"] == "assistant" for s in detail(client, mid)["segments"])
    # approving twice is refused
    assert client.post(f"/api/meetings/{mid}/interactions/{it['id']}/approve", json={}).status_code == 409
    assert client.post(f"/api/meetings/{mid}/interactions/99999/approve", json={}).status_code == 404
    client.post(f"/api/meetings/{mid}/stop")


def test_suggest_then_dismiss(client, services):
    mid, bot = start(client, response_policy="suggest", chat_replies=False)
    assert bot.chat == []  # chat replies off: no greeting
    client.portal.call(bot.chat_from, "Priya", "@Lumi what is the capital of France?")
    assert poll(lambda: any(i["status"] == "suggested" for i in detail(client, mid)["interactions"]))
    iid = detail(client, mid)["interactions"][0]["id"]
    r = client.post(f"/api/meetings/{mid}/interactions/{iid}/dismiss")
    assert r.status_code == 200 and r.json()["status"] == "dismissed"
    assert client.post(f"/api/meetings/{mid}/interactions/{iid}/dismiss").status_code == 409
    assert client.post(f"/api/meetings/{mid}/interactions/{iid}/approve", json={}).status_code == 409
    assert bot.chat == []
    client.post(f"/api/meetings/{mid}/stop")
    assert poll(lambda: detail(client, mid)["meeting"]["status"] == "ended")
    # suggestions that were never approved are not part of the minutes' answers
    assert client.post(f"/api/meetings/{mid}/interactions/{iid}/approve", json={}).status_code == 409


def test_silent_policy_never_posts_but_answers_dashboard(client, services):
    services.stt.push("Hey Lumi, what is the capital of France?")
    mid, bot = start(client, response_policy="silent")
    client.portal.call(bot.say_something)
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 1)
    it = detail(client, mid)["interactions"][0]
    assert it["status"] == "answered"
    client.portal.call(bot.chat_from, "Priya", "/summary")
    client.portal.call(bot.chat_from, "Priya", "/help")
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 2)
    a = client.post(f"/api/meetings/{mid}/ask", json={"question": "what was asked?", "broadcast": True})
    assert a.status_code == 200 and a.json()["answer"] and a.json()["status"] == "answered"
    assert bot.chat == [] and bot.spoken == []  # silent: no greeting, no answers, no speech
    client.post(f"/api/meetings/{mid}/stop")


def test_auto_policy_dedupes_repeated_questions(client, services):
    services.stt.push("Hey Lumi, what is the capital of France?")
    services.stt.push("Hey Lumi, what is the capital of France?")
    mid, bot = start(client, voice_replies=False)
    client.portal.call(bot.say_something)
    assert poll(lambda: len(detail(client, mid)["interactions"]) == 1)
    client.portal.call(bot.say_something)
    assert poll(lambda: len(detail(client, mid)["segments"]) >= 3)  # 2 spoken lines + 1 answer
    assert len(detail(client, mid)["interactions"]) == 1
    acts = client.get("/api/activity", params={"meeting_id": mid}).json()
    assert any(a["agent"] == "intent" and a["action"] == "duplicate" and a["status"] == "skipped" for a in acts)
    client.post(f"/api/meetings/{mid}/stop")


def test_dashboard_broadcast_counts_as_approval_in_suggest_mode(client, services):
    mid, bot = start(client, response_policy="suggest", voice_replies=False)
    n = len(bot.chat)
    r = client.post(f"/api/meetings/{mid}/ask", json={"question": "What is the capital of France?", "broadcast": True})
    assert r.json()["status"] == "answered" and len(bot.chat) == n + 1
    client.post(f"/api/meetings/{mid}/stop")


def test_agent_activity_is_recorded_and_streamed(client, services):
    services.stt.push("Hey Lumi, what is the capital of France?")
    mid, bot = start(client, voice_replies=True)
    with client.websocket_connect(f"/api/ws?meeting={mid}") as ws:
        client.portal.call(bot.say_something)
        agents = set()
        while not {"listening", "transcription", "intent", "research", "answer", "voice"} <= agents:
            ev = ws.receive_json()
            if ev["type"] == "activity":
                assert set(ev["data"]) >= {"id", "meeting_id", "created_at", "agent", "action", "detail", "duration_ms", "status"}
                agents.add(ev["data"]["agent"])
    acts = client.get("/api/activity", params={"meeting_id": mid, "limit": 500}).json()
    assert {"coordinator", "listening", "transcription", "intent", "context", "research", "answer", "voice"} <= {a["agent"] for a in acts}
    assert acts[0]["id"] > acts[-1]["id"]  # newest first
    client.post(f"/api/meetings/{mid}/stop")
    assert poll(lambda: detail(client, mid)["meeting"]["status"] == "ended")
    acts = client.get("/api/activity", params={"meeting_id": mid, "limit": 500}).json()
    assert any(a["agent"] == "summary" and a["action"] == "minutes" for a in acts)

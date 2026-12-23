"""Extension mode (Mode A): the browser extension streams PCM + chat over a WebSocket."""
import asyncio
import base64

import numpy as np
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import create_app
from app.meetings.base import BotCallbacks
from app.meetings.extension import ExtensionBridge
from app.speech.audio import SAMPLE_RATE, float_to_pcm16
from app.speech.vad import silero_available

from .fakes import FakeBot, factory
from .test_api import MEET, poll


@pytest.fixture
def client(services):
    FakeBot.instances.clear()
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        yield c


def until(ws, pred, max_msgs=2000):
    """Read events until pred(event) is true; returns (event, everything read)."""
    seen = []
    for _ in range(max_msgs):
        ev = ws.receive_json()
        seen.append(ev)
        if pred(ev):
            return ev, seen
    raise AssertionError(f"event not received; got types {[e['type'] for e in seen][-30:]}")


def frames(audio: np.ndarray, ms: int = 200) -> list[bytes]:
    pcm = float_to_pcm16(audio)
    step = SAMPLE_RATE * ms // 1000 * 2
    return [pcm[i:i + step] for i in range(0, len(pcm), step)]


def quiet(seconds: float) -> np.ndarray:
    return np.random.default_rng(5).normal(0, 0.003, int(seconds * SAMPLE_RATE)).astype(np.float32)


def start(client, **kw):
    r = client.post("/api/extension/sessions", json={"meeting_url": MEET, **kw})
    assert r.status_code == 201, r.text
    return r.json()


def test_start_session_validation(client):
    m = start(client)
    assert m["mode"] == "extension" and m["status"] == "in_meeting" and m["platform"] == "google_meet"
    assert m["response_policy"] == "suggest" and m["voice_replies"] is False and m["chat_replies"] is True
    assert m["started_at"]
    assert client.post("/api/extension/sessions", json={"meeting_url": "https://zoom.us/j/123"}).status_code == 422
    assert client.post("/api/extension/sessions", json={"meeting_url": MEET, "response_policy": "loud"}).status_code == 422
    assert client.post("/api/extension/sessions", json={}).status_code == 422
    assert client.get("/api/health").json()["extension_sessions"]["active"] == 1
    client.post(f"/api/meetings/{m['id']}/stop")


def test_end_to_end_speech_suggestion_approve(client, services, speech):
    """Real synthesized speech frames -> VAD -> (fake) STT -> addressed question -> suggestion -> approve
    -> send_chat + speak commands on the socket."""
    engine = "silero" if silero_available() else "energy"
    client.put("/api/settings", json={"audio": {"vad_engine": engine}})
    services.stt.push("Good morning everyone, let's get started.")
    services.stt.push("Hey Nova, what is the capital of France?")
    m = start(client, title="Weekly sync")
    mid = m["id"]
    audio = np.concatenate([quiet(0.6), speech("Good morning everyone, let's get started."), quiet(1.2),
                            speech("Hey Nova, what is the capital of France?"), quiet(1.5)])
    with client.websocket_connect(f"/api/extension/sessions/{mid}/stream") as ws:
        first = ws.receive_json()
        assert first["type"] == "status" and first["data"]["mode"] == "extension"
        ws.send_json({"type": "participants", "names": ["Priya", "Sam", "Priya", ""]})
        ev, _ = until(ws, lambda e: e["type"] == "status" and e["data"]["participants"])
        assert ev["data"]["participants"] == ["Priya", "Sam"]
        for f in frames(audio):
            ws.send_bytes(f)
        _, seen = until(ws, lambda e: e["type"] == "suggestion")
        sugg = [e for e in seen if e["type"] == "suggestion"][0]["data"]
        segs = [e["data"] for e in seen if e["type"] == "segment" and e["data"]["source"] == "audio"]
        assert [s["text"] for s in segs] == ["Good morning everyone, let's get started.",
                                            "Hey Nova, what is the capital of France?"]
        assert segs[0]["offset_s"] < segs[1]["offset_s"] and segs[1]["duration_s"] > 1.0
        assert any(e["type"] == "activity" and e["data"]["agent"] == "listening" and engine in e["data"]["detail"]
                   for e in seen)
        assert sugg["status"] == "suggested" and sugg["channel"] == "voice" and sugg["sources"]
        assert not any(e["type"] in ("send_chat", "speak") for e in seen)  # suggest: nothing posted yet

        ws.send_json({"type": "approve", "interaction_id": sugg["id"], "chat": True, "voice": True})
        cmd, seen = until(ws, lambda e: e["type"] == "speak")
        chat_cmds = [e for e in seen if e["type"] == "send_chat"]
        assert len(chat_cmds) == 1
        chat_text = chat_cmds[0]["data"]["text"]
        assert chat_cmds[0]["data"]["interaction_id"] == sugg["id"] and "Sources:" in chat_text
        assert cmd["data"]["interaction_id"] == sugg["id"] and cmd["data"]["text"]
        assert base64.b64decode(cmd["data"]["wav_b64"])[:4] == b"RIFF"
        if not any(e["type"] == "interaction" and e["data"]["status"] == "approved" for e in seen):
            until(ws, lambda e: e["type"] == "interaction" and e["data"]["status"] == "approved")  # bus vs command order

        # the extension types the answer; reading it back from the chat panel must not loop
        ws.send_json({"type": "chat_sent", "text": chat_text})
        ws.send_json({"type": "chat", "sender": "You", "text": chat_text})
        ws.send_json({"type": "chat", "sender": "Priya", "text": "@Nova who created the Python language?"})
        sugg2, _ = until(ws, lambda e: e["type"] == "suggestion")
        assert sugg2["data"]["channel"] == "chat" and sugg2["data"]["asked_by"] == "Priya"
        ws.send_json({"type": "dismiss", "interaction_id": sugg2["data"]["id"]})
        until(ws, lambda e: e["type"] == "interaction" and e["data"]["status"] == "dismissed")

        # a private question typed in the extension: answered, never posted
        ws.send_json({"type": "ask", "question": "what did we discuss so far?"})
        ans, seen = until(ws, lambda e: e["type"] == "interaction" and e["data"]["channel"] == "extension")
        assert ans["data"]["status"] == "answered" and not any(e["type"] == "send_chat" for e in seen)

        ws.send_json({"type": "ping"})
        until(ws, lambda e: e["type"] == "ping")
        ws.send_json({"type": "launch_rockets"})
        err, _ = until(ws, lambda e: e["type"] == "error")
        assert "Unknown message type" in err["data"]["message"]
        ws.send_json({"type": "chat", "text": ""})
        until(ws, lambda e: e["type"] == "error" and "Invalid message" in e["data"]["message"])
        ws.send_text("{not json")
        until(ws, lambda e: e["type"] == "error")

        ws.send_json({"type": "stop"})
        _, seen = until(ws, lambda e: e["type"] == "status" and e["data"]["status"] == "ended")
        assert any(e["type"] == "summary" for e in seen)
        with pytest.raises(WebSocketDisconnect):
            for _ in range(200):
                ws.receive_json()

    d = client.get(f"/api/meetings/{mid}").json()
    chats = [s for s in d["segments"] if s["source"] == "chat"]
    assert [c["speaker"] for c in chats] == ["Priya"]  # our own posted answer was not re-ingested
    assert d["meeting"]["status"] == "ended" and d["meeting"]["summary"]["title"]
    assert {i["status"] for i in d["interactions"]} == {"approved", "dismissed", "answered"}
    assert d["meeting"]["participants"] == ["Priya", "Sam"]


def test_auto_policy_reconnect_and_backlog(client, services):
    m = start(client, response_policy="auto", voice_replies=False)
    mid = m["id"]
    with client.websocket_connect(f"/api/extension/sessions/{mid}/stream") as ws:
        hello, _ = until(ws, lambda e: e["type"] == "send_chat")  # auto + chat: the AI introduces itself
        assert "AI assistant" in hello["data"]["text"]
    # disconnected: commands are kept for the next socket
    r = client.post(f"/api/meetings/{mid}/ask", json={"question": "What is the capital of France?", "broadcast": True})
    assert r.status_code == 200
    with client.websocket_connect(f"/api/extension/sessions/{mid}/stream") as ws:
        cmd, _ = until(ws, lambda e: e["type"] == "send_chat")
        assert "example.org/paris" in cmd["data"]["text"] and cmd["data"]["interaction_id"] == r.json()["interaction_id"]
        diag = client.get(f"/api/meetings/{mid}").json()["diagnostics"]
        assert diag["mode"] == "extension" and diag["bot"]["connected_sockets"] == 1
    client.post(f"/api/meetings/{mid}/stop")
    assert poll(lambda: client.get(f"/api/meetings/{mid}").json()["meeting"]["status"] == "ended")


def test_silent_extension_session_never_commands(client, services):
    m = start(client, response_policy="silent")
    with client.websocket_connect(f"/api/extension/sessions/{m['id']}/stream") as ws:
        ws.send_json({"type": "chat", "sender": "Sam", "text": "@Nova what is the capital of France?"})
        ev, seen = until(ws, lambda e: e["type"] == "interaction")
        assert ev["data"]["status"] == "answered"
        ws.send_json({"type": "stop"})
        _, more = until(ws, lambda e: e["type"] == "status" and e["data"]["status"] == "ended")
        assert not any(e["type"] in ("send_chat", "speak", "suggestion") for e in seen + more)


def test_oversized_frame_closes_socket(client):
    m = start(client)
    with client.websocket_connect(f"/api/extension/sessions/{m['id']}/stream") as ws:
        ws.receive_json()
        ws.send_bytes(b"\x00" * 1_000_002)
        until(ws, lambda e: e["type"] == "error" and "too large" in e["data"]["message"])
        with pytest.raises(WebSocketDisconnect) as exc:
            for _ in range(50):
                ws.receive_json()
        assert exc.value.code == 1009
    # the session itself survives and accepts a new socket
    with client.websocket_connect(f"/api/extension/sessions/{m['id']}/stream") as ws:
        assert ws.receive_json()["type"] == "status"
    client.post(f"/api/meetings/{m['id']}/stop")


def test_stream_rejects_unknown_and_bot_sessions(client):
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect("/api/extension/sessions/nope/stream") as ws:
            ws.receive_json()
    assert exc.value.code == 4404
    mid = client.post("/api/meetings", json={"url": MEET}).json()["id"]
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/api/extension/sessions/{mid}/stream") as ws:
            ws.receive_json()
    client.post(f"/api/meetings/{mid}/stop")


def test_stream_requires_token(services):
    services.settings.api_token = "s3cret"
    with TestClient(create_app(services=services, bot_factory=factory())) as c:
        h = {"Authorization": "Bearer s3cret"}
        assert c.post("/api/extension/sessions", json={"meeting_url": MEET}).status_code == 401
        mid = c.post("/api/extension/sessions", json={"meeting_url": MEET}, headers=h).json()["id"]
        with pytest.raises(WebSocketDisconnect) as exc:
            with c.websocket_connect(f"/api/extension/sessions/{mid}/stream") as ws:
                ws.receive_json()
        assert exc.value.code == 4401
        with c.websocket_connect(f"/api/extension/sessions/{mid}/stream?token=s3cret") as ws:
            assert ws.receive_json()["type"] == "status"
        c.post(f"/api/meetings/{mid}/stop", headers=h)


async def test_bridge_idle_timeout_and_echo_filter():
    got = []
    cb = BotCallbacks(on_audio=lambda a: got.append(a.size), on_chat=lambda s, t: got.append(t),
                      on_status=lambda s, d: None)
    now = [0.0]
    bridge = ExtensionBridge("google_meet", MEET, "Nova", cb, idle_timeout_s=0.2, clock=lambda: now[0])
    await bridge.start()
    bridge.feed_pcm(b"\x01\x00" * 160 + b"\x01")  # odd byte dropped
    assert got == [160]
    await bridge.send_chat("Paris is the capital [1].\n\nSources:\n[1] Paris - https://example.org/paris")
    assert not await bridge.on_chat("You", "Paris is the capital [1]. Sources: [1] Paris - https://example.org/paris")
    assert await bridge.on_chat("Sam", "Something else entirely")
    assert len(bridge.backlog) == 1  # no socket: the command waits
    q = bridge.attach()
    assert q.get_nowait()["type"] == "send_chat" and not bridge.backlog
    now[0] = 1.0  # silence for longer than the idle timeout
    reason = await asyncio.wait_for(bridge.wait_until_ended(), 2)
    assert "stopped sending" in reason

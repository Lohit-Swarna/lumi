"""Extension mode (Mode A): the Chrome extension streams the meeting tab's audio and chat.

The desktop companion's ``listen_local`` sessions (``mode: "local"``) use the same stream protocol.
"""
from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, ValidationError

from ..services.manager import CapacityError, SessionManager
from ..services.session import MeetingSession, PolicyError
from .deps import manager, require_token, ws_token_ok

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/extension", dependencies=[Depends(require_token)])
ws_router = APIRouter(prefix="/api/extension")

LANG = r"^[A-Za-z]{0,3}(-[A-Za-z0-9]{1,8})?$"
MAX_TEXT_FRAME = 64_000


class ExtensionStart(BaseModel):
    meeting_url: str = Field(..., min_length=5, max_length=2000)
    title: str = Field("", max_length=200)
    bot_name: str = Field("", max_length=60)
    language: str | None = Field(None, max_length=10, pattern=LANG)
    translate_to: str | None = Field(None, max_length=10, pattern=LANG)
    response_policy: Literal["auto", "suggest", "silent"] = "suggest"
    voice_replies: bool = False
    chat_replies: bool = True


@router.post("/sessions", status_code=201)
async def start_extension_session(body: ExtensionStart, mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    try:
        return await mgr.start_extension(url=body.meeting_url, title=body.title, bot_name=body.bot_name,
                                         language=body.language, translate_to=body.translate_to,
                                         response_policy=body.response_policy, voice_replies=body.voice_replies,
                                         chat_replies=body.chat_replies)
    except CapacityError as e:
        raise HTTPException(429, str(e)) from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


# ------------------------------------------------------------------ stream messages
class ChatMsg(BaseModel):
    type: Literal["chat"]
    sender: str = Field("", max_length=120)
    text: str = Field(..., min_length=1, max_length=8000)


class ParticipantsMsg(BaseModel):
    type: Literal["participants"]
    names: list[str] = Field(default_factory=list, max_length=500)


class AskMsg(BaseModel):
    type: Literal["ask"]
    question: str = Field(..., min_length=1, max_length=2000)
    broadcast: bool = False


class ChatSentMsg(BaseModel):
    type: Literal["chat_sent"]
    text: str = Field(..., min_length=1, max_length=16000)


class ApproveMsg(BaseModel):
    type: Literal["approve"]
    interaction_id: int
    chat: bool = True
    voice: bool = False


class DismissMsg(BaseModel):
    type: Literal["dismiss"]
    interaction_id: int


class SimpleMsg(BaseModel):
    type: Literal["stop", "ping"]


class AudioFormatMsg(BaseModel):
    """v4: ``tagged: true`` -> every following binary frame starts with one source byte (m / s / 0x00)."""
    type: Literal["audio_format"]
    tagged: bool = False


class AudioMsg(BaseModel):
    """v4: one chunk of PCM16 as base64 with its source, for clients that can't send binary frames."""
    type: Literal["audio"]
    source: Literal["mic", "system", ""] = ""
    pcm_b64: str = Field(..., min_length=2, max_length=60_000)


SOURCE_TAGS = {0x6D: "mic", 0x73: "system", 0x00: ""}

MESSAGES: dict[str, type[BaseModel]] = {"chat": ChatMsg, "participants": ParticipantsMsg, "ask": AskMsg,
                                        "chat_sent": ChatSentMsg, "approve": ApproveMsg, "dismiss": DismissMsg,
                                        "stop": SimpleMsg, "ping": SimpleMsg, "audio_format": AudioFormatMsg,
                                        "audio": AudioMsg}


def _event(meeting_id: str, kind: str, data: Any) -> dict[str, Any]:
    return {"type": kind, "meeting_id": meeting_id, "data": data}


def _put(q: asyncio.Queue, item: dict[str, Any]) -> None:
    if q.full():
        try:
            q.get_nowait()
        except asyncio.QueueEmpty:
            pass
    q.put_nowait(item)


@ws_router.websocket("/sessions/{meeting_id}/stream")
async def extension_stream(ws: WebSocket, meeting_id: str) -> None:
    if not ws_token_ok(ws):
        await ws.close(code=4401)
        return
    mgr: SessionManager = ws.app.state.manager
    session: MeetingSession | None = mgr.sessions.get(meeting_id)
    if session is None or session.mode not in ("extension", "local"):
        await ws.close(code=4404)
        return
    for _ in range(250):  # the session creates its bridge as soon as it starts running
        if session.bridge is not None:
            break
        await asyncio.sleep(0.02)
    bridge = session.bridge
    if bridge is None or bridge.ended:
        await ws.close(code=4410)
        return
    await ws.accept()
    bus = ws.app.state.services.bus
    max_frame = ws.app.state.services.settings.extension_max_frame_bytes
    out = bridge.attach()
    busq = bus.subscribe(meeting_id)
    _put(out, _event(meeting_id, "status", session.meeting.to_dict()))
    tagged = False  # per socket: binary frames carry a source byte (v4 "audio_format")

    def spawn(coro) -> None:  # noqa: ANN001
        session._spawn(coro)  # owned by the session: a reconnect doesn't cancel a question being answered

    def error(message: str) -> None:
        _put(out, _event(meeting_id, "error", {"message": message}))

    async def guarded(coro, what: str) -> None:  # noqa: ANN001
        try:
            await coro
        except (KeyError, PolicyError, ValueError) as e:
            error(f"{what} failed: {e}")
        except Exception as e:  # noqa: BLE001
            log.warning("extension %s failed: %s", what, e)
            error(f"{what} failed")

    async def pump_bus() -> None:
        while True:
            _put(out, await busq.get())

    async def sender() -> None:
        while True:
            try:
                event = await asyncio.wait_for(out.get(), timeout=25)
            except asyncio.TimeoutError:
                event = _event(meeting_id, "ping", None)
            await ws.send_json(event)

    async def handle_text(raw: str) -> None:
        nonlocal tagged
        if len(raw) > MAX_TEXT_FRAME:
            error("Message too large")
            return
        try:
            data = json.loads(raw)
            kind = data.get("type") if isinstance(data, dict) else None
            model = MESSAGES.get(kind) if isinstance(kind, str) else None
            if model is None:
                error(f"Unknown message type: {str(kind)[:40]}")
                return
            msg = model.model_validate(data)
        except (ValueError, ValidationError) as e:
            error(f"Invalid message: {str(e).splitlines()[0][:200]}")
            return
        bridge.touch()
        if isinstance(msg, ChatMsg):
            spawn(guarded(bridge.on_chat(msg.sender or "Participant", msg.text), "chat"))
        elif isinstance(msg, ParticipantsMsg):
            session.set_participants([n for n in msg.names if isinstance(n, str)])
        elif isinstance(msg, AskMsg):
            spawn(guarded(session.ask_from_extension(msg.question, msg.broadcast), "ask"))
        elif isinstance(msg, ChatSentMsg):
            bridge.chat_sent(msg.text)
        elif isinstance(msg, AudioFormatMsg):
            tagged = msg.tagged
        elif isinstance(msg, AudioMsg):
            try:
                pcm = base64.b64decode(msg.pcm_b64, validate=True)
            except (ValueError, binascii.Error):
                error("Invalid audio: pcm_b64 is not base64")
                return
            if len(pcm) > max_frame:
                error(f"Audio frame too large ({len(pcm)} bytes, max {max_frame})")
                return
            bridge.feed_pcm(pcm, msg.source)
        elif isinstance(msg, ApproveMsg):
            spawn(guarded(session.approve(msg.interaction_id, chat=msg.chat, voice=msg.voice), "approve"))
        elif isinstance(msg, DismissMsg):
            spawn(guarded(_dismiss(mgr, meeting_id, msg.interaction_id), "dismiss"))
        elif msg.type == "stop":
            bridge.end("Stopped from the extension")
            await session.stop()
        elif msg.type == "ping":
            _put(out, _event(meeting_id, "ping", {"reply": True}))

    async def receiver() -> str:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                return "disconnected"
            data = msg.get("bytes")
            if data is not None:
                if len(data) > max_frame:
                    error(f"Audio frame too large ({len(data)} bytes, max {max_frame})")
                    await asyncio.sleep(0.05)
                    return "frame-too-large"
                if tagged:
                    if not data:
                        continue
                    source = SOURCE_TAGS.get(data[0])
                    if source is None:
                        error("Unknown audio source tag (expected 'm', 's' or 0)")
                        continue
                    bridge.feed_pcm(data[1:], source)
                else:
                    bridge.feed_pcm(data)
                continue
            text = msg.get("text")
            if text is not None:
                await handle_text(text)

    session_task = mgr.tasks.get(meeting_id)
    recv = asyncio.create_task(receiver())
    send = asyncio.create_task(sender())
    pump = asyncio.create_task(pump_bus())
    watch = [recv, send] + ([asyncio.ensure_future(asyncio.shield(session_task))] if session_task else [])
    close_code = 1000
    try:
        done, _ = await asyncio.wait(watch, return_when=asyncio.FIRST_COMPLETED)
        if recv in done and not recv.cancelled() and recv.exception() is None and recv.result() == "frame-too-large":
            close_code = 1009
        elif recv not in done and send not in done:  # the session ended: deliver the last events, then close
            for _ in range(100):
                if busq.empty() and out.empty():
                    break
                await asyncio.sleep(0.02)
            await asyncio.sleep(0.05)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        for t in (recv, send, pump, *watch[2:]):
            t.cancel()
        bridge.detach(out)
        bus.unsubscribe(meeting_id, busq)
        try:
            await ws.close(code=close_code)
        except Exception:  # noqa: BLE001
            pass


async def _dismiss(mgr: SessionManager, meeting_id: str, interaction_id: int) -> None:
    mgr.dismiss(meeting_id, interaction_id)

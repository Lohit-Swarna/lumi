from __future__ import annotations

import asyncio
import time
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, Field

from .. import exports
from ..agent.agent import MeetingAgent
from ..meetings import detect_platform, normalize_meet_url
from ..speech.audio import read_wav_bytes, resample
from ..services.container import Services
from ..services.manager import CapacityError, SessionManager
from .deps import manager, require_token, services, ws_token_ok

router = APIRouter(prefix="/api", dependencies=[Depends(require_token)])
ws_router = APIRouter(prefix="/api")


class StartMeeting(BaseModel):
    url: str = Field(..., min_length=5, max_length=2000)
    platform: str = ""
    bot_name: str = Field("", max_length=60)
    title: str = Field("", max_length=200)
    language: str = Field("", max_length=10)
    translate_to: str = Field("", max_length=10)
    voice_replies: bool = True
    chat_replies: bool = True
    post_translations: bool = False


class AskBody(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)
    broadcast: bool = False


class SimulateBody(BaseModel):
    say: str = Field("", max_length=1000)
    chat: str = Field("", max_length=2000)
    sender: str = Field("Alex", max_length=60)


class PlaygroundAsk(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)
    force_search: bool = False
    language: str = ""


class TranslateBody(BaseModel):
    text: str = Field(..., min_length=1, max_length=8000)
    target: str = Field(..., min_length=2, max_length=20)


class SpeakBody(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)


# ------------------------------------------------------------------ system
@router.get("/health")
async def health(svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    llm, search = await asyncio.gather(svc.llm.health(), svc.search.health() if svc.search else _none())
    return {
        "ok": bool(llm.get("ok")),
        "llm": {"backend": svc.llm.name, **llm},
        "search": search,
        "stt": {"backend": svc.stt.name, **svc.stt.health()},
        "tts": {"backend": svc.tts.name, **svc.tts.health()},
        "bots": {"active": mgr.active_count(), "limit": svc.settings.max_concurrent_bots},
        "version": "1.0.0",
    }


async def _none() -> dict[str, Any]:
    return {"ok": False, "error": "search disabled"}


@router.get("/config")
async def public_config(svc: Services = Depends(services)) -> dict[str, Any]:
    s = svc.settings
    return {"app_name": s.app_name, "default_bot_name": s.default_bot_name, "model": s.ollama_model,
            "whisper_model": s.whisper_model, "auth": bool(s.api_token)}


# ------------------------------------------------------------------ meetings
@router.get("/meetings")
async def list_meetings(svc: Services = Depends(services)) -> list[dict[str, Any]]:
    return [m.to_dict() for m in svc.db.list_meetings()]


@router.post("/meetings", status_code=201)
async def start_meeting(body: StartMeeting, mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    try:
        return await mgr.start(**body.model_dump())
    except CapacityError as e:
        raise HTTPException(429, str(e)) from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@router.get("/meetings/detect")
async def detect(url: str) -> dict[str, str]:
    u = normalize_meet_url(url)
    return {"url": u, "platform": detect_platform(u)}


@router.post("/meetings/test", status_code=201)
async def start_test_meeting(platform: str = Query("meet", pattern="^(meet|teams)$"), bot_name: str = "",
                             svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    """Start the bot in the bundled mock meeting, to try the full pipeline without a real call."""
    import secrets
    base = svc.settings.public_base_url.rstrip("/")
    url = f"{base}/mock/{platform}/{secrets.token_hex(4)}"
    try:
        return await mgr.start(url=url, platform=f"mock_{platform}", bot_name=bot_name)
    except CapacityError as e:
        raise HTTPException(429, str(e)) from e


@router.get("/meetings/{meeting_id}")
async def get_meeting(meeting_id: str, svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    m = svc.db.get_meeting(meeting_id)
    if m is None:
        raise HTTPException(404, "Meeting not found")
    session = mgr.sessions.get(meeting_id)
    return {
        "meeting": m.to_dict(),
        "segments": [s.to_dict() for s in svc.db.segments(meeting_id)],
        "interactions": [i.to_dict() for i in svc.db.interactions(meeting_id)],
        "notes": m.running_summary,
        "live": session is not None,
        "diagnostics": await session.diagnostics() if session else None,
    }


@router.post("/meetings/{meeting_id}/stop")
async def stop_meeting(meeting_id: str, mgr: SessionManager = Depends(manager)) -> dict[str, bool]:
    if not await mgr.stop(meeting_id):
        raise HTTPException(404, "Meeting is not running")
    return {"stopping": True}


@router.delete("/meetings/{meeting_id}")
async def delete_meeting(meeting_id: str, svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> dict[str, bool]:
    if meeting_id in mgr.sessions:
        raise HTTPException(409, "Stop the meeting before deleting it")
    if not svc.db.delete_meeting(meeting_id):
        raise HTTPException(404, "Meeting not found")
    return {"deleted": True}


@router.post("/meetings/{meeting_id}/ask")
async def ask_meeting(meeting_id: str, body: AskBody, mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    try:
        return await mgr.ask(meeting_id, body.question, body.broadcast)
    except KeyError as e:
        raise HTTPException(404, "Meeting not found") from e


@router.post("/meetings/{meeting_id}/simulate")
async def simulate(meeting_id: str, body: SimulateBody, mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    session = mgr.sessions.get(meeting_id)
    if session is None:
        raise HTTPException(404, "Meeting is not running")
    try:
        return await session.simulate(say=body.say, chat=body.chat, sender=body.sender)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@router.post("/meetings/{meeting_id}/summary")
async def regenerate_summary(meeting_id: str, svc: Services = Depends(services)) -> dict[str, Any]:
    m = svc.db.get_meeting(meeting_id)
    if m is None:
        raise HTTPException(404, "Meeting not found")
    lines = [f"{s.speaker}: {s.text}" for s in svc.db.segments(meeting_id)]
    agent = MeetingAgent(svc.llm, None, None, name=m.bot_name, context_chars=svc.settings.llm_context_chars)
    async with svc.llm_slots:
        summary = await agent.summarize_meeting("\n".join(lines), m.language)
    m = svc.db.update_meeting(meeting_id, summary=summary)
    svc.bus.publish(meeting_id, "summary", summary)
    return summary


@router.get("/meetings/{meeting_id}/export")
async def export(meeting_id: str, format: str = Query("md", pattern="^(md|txt|srt|json)$"),
                 svc: Services = Depends(services)) -> Response:
    m = svc.db.get_meeting(meeting_id)
    if m is None:
        raise HTTPException(404, "Meeting not found")
    segs, its = svc.db.segments(meeting_id), svc.db.interactions(meeting_id)
    body, mime = {
        "md": (lambda: exports.to_markdown(m, segs, its), "text/markdown"),
        "txt": (lambda: exports.to_text(segs), "text/plain"),
        "srt": (lambda: exports.to_srt(segs), "application/x-subrip"),
        "json": (lambda: exports.to_json(m, segs, its), "application/json"),
    }[format]
    return Response(body(), media_type=f"{mime}; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="meeting-{meeting_id}.{format}"'})


# ------------------------------------------------------------------ assistant playground (no meeting needed)
@router.post("/assistant/ask")
async def playground_ask(body: PlaygroundAsk, svc: Services = Depends(services)) -> dict[str, Any]:
    agent = MeetingAgent(svc.llm, svc.search, svc.reader, name=svc.settings.default_bot_name,
                         search_results=svc.settings.search_results, pages_to_read=svc.settings.pages_to_read)
    async with svc.llm_slots:
        ans = await agent.answer(body.question, asker="you", language=body.language, force_search=body.force_search)
    return {"answer": ans.text, "spoken": ans.spoken, "sources": ans.sources, "used_search": ans.used_search,
            "action": ans.action, "latency_ms": ans.latency_ms, "error": ans.error}


@router.post("/assistant/translate")
async def playground_translate(body: TranslateBody, svc: Services = Depends(services)) -> dict[str, str]:
    agent = MeetingAgent(svc.llm, None, None)
    async with svc.llm_slots:
        return {"translation": await agent.translate(body.text, body.target)}


@router.post("/assistant/speak")
async def playground_speak(body: SpeakBody, svc: Services = Depends(services)) -> Response:
    try:
        speech = await svc.tts.synthesize(body.text)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(503, f"Text-to-speech failed: {e}") from e
    return Response(speech.wav, media_type="audio/wav")


@router.post("/assistant/transcribe")
async def playground_transcribe(file: UploadFile = File(...), svc: Services = Depends(services)) -> dict[str, Any]:
    data = await file.read()
    if len(data) > 50_000_000:
        raise HTTPException(413, "File too large (50 MB max)")
    try:
        audio, rate = read_wav_bytes(data)
    except Exception:
        audio, rate = await _decode_with_ffmpeg(data)
    t0 = time.perf_counter()
    async with svc.stt_slots:
        tr = await svc.stt.transcribe(resample(audio, rate))
    return {"text": tr.text, "language": tr.language, "seconds": round(audio.size / rate, 2),
            "latency_ms": int((time.perf_counter() - t0) * 1000)}


async def _decode_with_ffmpeg(data: bytes):
    proc = await asyncio.create_subprocess_exec("ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-ar", "16000",
                                                "-f", "wav", "pipe:1", stdin=asyncio.subprocess.PIPE,
                                                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    out, err = await proc.communicate(data)
    if proc.returncode != 0:
        raise HTTPException(415, "Unsupported audio file (send WAV, or install ffmpeg for other formats)")
    return read_wav_bytes(out)


# ------------------------------------------------------------------ live events
@ws_router.websocket("/ws")
async def events_ws(ws: WebSocket, meeting: str = "*") -> None:
    if not ws_token_ok(ws):
        await ws.close(code=4401)
        return
    await ws.accept()
    bus = ws.app.state.services.bus
    q = bus.subscribe(meeting)
    try:
        while True:
            try:
                event = await asyncio.wait_for(q.get(), timeout=25)
            except asyncio.TimeoutError:
                event = {"type": "ping", "data": None}
            await ws.send_json(event)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        bus.unsubscribe(meeting, q)

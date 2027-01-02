from __future__ import annotations

import asyncio
import time
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .. import exports
from ..agent.activity import ActivityLog
from ..agent.agent import MeetingAgent
from ..meetings import detect_platform, normalize_meet_url
from ..speech.audio import read_wav_bytes, resample
from ..speech.languages import notes_language
from ..speech.vad import silero_available
from ..services.container import Services
from ..services.manager import CapacityError, SessionManager
from ..services.session import SCREEN_MAX_BYTES, PolicyError
from .deps import manager, require_token, services, ws_token_ok

VERSION = "2.0.0"
Policy = Literal["auto", "suggest", "silent"]
LANG = r"^[A-Za-z]{0,3}(-[A-Za-z0-9]{1,8})?$"

router = APIRouter(prefix="/api", dependencies=[Depends(require_token)])
ws_router = APIRouter(prefix="/api")


class StartMeeting(BaseModel):
    url: str = Field(..., min_length=5, max_length=2000)
    platform: str = Field("", max_length=20)
    bot_name: str = Field("", max_length=60)
    title: str = Field("", max_length=200)
    language: str | None = Field(None, max_length=10, pattern=LANG)
    translate_to: str | None = Field(None, max_length=10, pattern=LANG)
    voice_replies: bool | None = None
    chat_replies: bool | None = None
    post_translations: bool | None = None
    response_policy: Policy | None = None


class ApproveBody(BaseModel):
    chat: bool = True
    voice: bool = False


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
    language: str = Field("", max_length=10)


class TranslateBody(BaseModel):
    text: str = Field(..., min_length=1, max_length=8000)
    target: str = Field(..., min_length=2, max_length=20)


class SpeakBody(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)


# ------------------------------------------------------------------ system
@router.get("/health")
async def health(request: Request, svc: Services = Depends(services),
                 mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    llm, search, embedding = await asyncio.gather(svc.llm.health(), svc.search.health() if svc.search else _none(),
                                                  svc.embedder.health() if svc.embedder else _none("disabled"))
    rt = svc.runtime.current()
    vad_engine = rt.audio.vad_engine
    vad_ok = vad_engine == "energy" or await asyncio.to_thread(silero_available)
    out: dict[str, Any] = {
        "ok": bool(llm.get("ok")),
        "llm": {"backend": svc.llm.name, **llm},
        "search": search,
        "stt": {"backend": svc.stt.name, **svc.stt.health()},
        "tts": {"backend": svc.tts.name, **svc.tts.health()},
        "db": svc.db.ping(),
        "vad": {"engine": vad_engine if vad_ok else "energy", "configured": vad_engine, "ok": True,
                **({} if vad_ok else {"error": "Silero VAD unavailable; using the energy VAD"})},
        "embedding": {"backend": svc.embedder.name if svc.embedder else "none", **embedding,
                      "store": svc.vector_store.name if svc.vector_store else "none"},
        "cache": {"backend": svc.cache.name if svc.cache else "none"},
        "bots": {"active": mgr.active_count("bot"), "limit": svc.settings.max_concurrent_bots},
        "extension_sessions": {"active": mgr.active_count("extension"), "limit": svc.settings.max_extension_sessions},
        "desktop": svc.settings.desktop,
        "version": VERSION,
    }
    if svc.setup is not None:
        comps = svc.setup.components()
        out["setup"] = {"ready": svc.setup.ready(comps), "profile": svc.setup.profile, "installing": svc.setup.installing,
                        "missing": [c["id"] for c in comps if c["required"] and c["status"] != "ready"]}
    if svc.local_runtime is not None:
        out["runtime"] = svc.local_runtime.health()
    companion = getattr(request.app.state, "companion", None)
    if companion is not None:
        out["companion"] = companion.health()
    if svc.settings.redis_url and svc.cache is not None:
        out["redis"] = await svc.cache.health()
    return out


async def _none(error: str = "search disabled") -> dict[str, Any]:
    return {"ok": False, "error": error}


@router.get("/config")
async def public_config(svc: Services = Depends(services)) -> dict[str, Any]:
    s = svc.settings
    rt = svc.runtime.current()
    return {"app_name": s.app_name, "default_bot_name": rt.assistant.bot_name, "model": rt.models.llm_model,
            "whisper_model": rt.models.whisper_model, "auth": svc.auth.auth_required,
            "response_policy": rt.assistant.response_policy, "desktop": s.desktop, "llm_backend": s.llm_backend,
            "search_backend": s.search_backend, "version": VERSION}


# ------------------------------------------------------------------ meetings
@router.get("/meetings")
async def list_meetings(svc: Services = Depends(services)) -> list[dict[str, Any]]:
    return [m.to_dict() for m in svc.db.list_meetings()]


@router.post("/meetings", status_code=201)
async def start_meeting(body: StartMeeting, mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    try:
        return await mgr.start(**body.model_dump(), mode="bot")
    except CapacityError as e:
        raise HTTPException(429, str(e)) from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@router.get("/meetings/detect")
async def detect(url: str) -> dict[str, str]:
    u = normalize_meet_url(url)
    return {"url": u, "platform": detect_platform(u)}


@router.post("/meetings/test", status_code=201)
async def start_test_meeting(platform: str = Query("meet", pattern="^(meet|teams|zoom)$"), bot_name: str = "",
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


@router.post("/meetings/{meeting_id}/interactions/{interaction_id}/approve")
async def approve_interaction(meeting_id: str, interaction_id: int, body: ApproveBody | None = None,
                              svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    body = body or ApproveBody()
    if svc.db.get_meeting(meeting_id) is None:
        raise HTTPException(404, "Meeting not found")
    session = mgr.sessions.get(meeting_id)
    if session is None:
        raise HTTPException(409, "Meeting is not running")
    try:
        return await session.approve(interaction_id, chat=body.chat, voice=body.voice)
    except KeyError as e:
        raise HTTPException(404, "Interaction not found") from e
    except PolicyError as e:
        raise HTTPException(409, str(e)) from e


@router.post("/meetings/{meeting_id}/interactions/{interaction_id}/dismiss")
async def dismiss_interaction(meeting_id: str, interaction_id: int, mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    try:
        return mgr.dismiss(meeting_id, interaction_id)
    except KeyError as e:
        raise HTTPException(404, "Interaction not found") from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@router.delete("/meetings/{meeting_id}/memory")
async def delete_meeting_memory(meeting_id: str, svc: Services = Depends(services),
                                mgr: SessionManager = Depends(manager)) -> dict[str, bool]:
    """Forget the notes and semantic memory of a meeting; the transcript stays."""
    if svc.db.get_meeting(meeting_id) is None:
        raise HTTPException(404, "Meeting not found")
    session = mgr.sessions.get(meeting_id)
    if session is not None:
        session.clear_memory()
    svc.db.clear_memory(meeting_id)
    svc.bus.publish(meeting_id, "notes", {"notes": "", "locked": False})
    return {"deleted": True}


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
    agent = MeetingAgent(svc.llm, None, None, name=m.bot_name, context_chars=svc.settings.llm_context_chars,
                         activity=ActivityLog(svc.db, svc.bus, meeting_id))
    async with svc.llm_slots:
        summary = await agent.summarize_meeting("\n".join(lines), notes_language(
            m.language, svc.runtime.current().language.summary_language))
    m = svc.db.update_meeting(meeting_id, summary=summary)
    svc.bus.publish(meeting_id, "summary", summary)
    return summary


@router.get("/meetings/{meeting_id}/export")
async def export(meeting_id: str, format: str = Query("md", pattern="^(md|txt|srt|json)$"),
                 svc: Services = Depends(services)) -> Response:
    m = svc.db.get_meeting(meeting_id)
    if m is None:
        raise HTTPException(404, "Meeting not found")
    segs, its, arts = svc.db.segments(meeting_id), svc.db.interactions(meeting_id), svc.db.artifacts(meeting_id)
    body, mime = {
        "md": (lambda: exports.to_markdown(m, segs, its, arts), "text/markdown"),
        "txt": (lambda: exports.to_text(segs), "text/plain"),
        "srt": (lambda: exports.to_srt(segs), "application/x-subrip"),
        "json": (lambda: exports.to_json(m, segs, its, arts), "application/json"),
    }[format]
    return Response(body(), media_type=f"{mime}; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="meeting-{meeting_id}.{format}"'})


# ------------------------------------------------------------------ v4: screen, search, recap email
SCREEN_TYPES = {b"\x89PNG": "image/png", b"\xff\xd8\xff": "image/jpeg", b"RIFF": "image/webp"}


def _image_type(data: bytes) -> str | None:
    for magic, mime in SCREEN_TYPES.items():
        if data.startswith(magic) and (mime != "image/webp" or data[8:12] == b"WEBP"):
            return mime
    return None


@router.post("/meetings/{meeting_id}/screen")
async def post_screen(meeting_id: str, request: Request, svc: Services = Depends(services),
                      mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    """A picture of the shared screen from the extension's tab capture or the desktop app (PNG/JPEG/WebP,
    at most 5 MB): multipart (``file`` or ``image``) or JSON ``{"image_b64", "mime"?}``. Kept in memory only
    until Lumi describes it."""
    import base64
    import binascii
    if svc.db.get_meeting(meeting_id) is None:
        raise HTTPException(404, "Meeting not found")
    session = mgr.sessions.get(meeting_id)
    if session is None:
        raise HTTPException(409, "Meeting is not running")
    length = int(request.headers.get("content-length") or 0)
    if length > SCREEN_MAX_BYTES * 4 // 3 + 4096:
        raise HTTPException(413, "The picture is larger than 5 MB")
    ctype = request.headers.get("content-type", "")
    data: bytes = b""
    if ctype.startswith("multipart/form-data"):
        form = await request.form()
        up = form.get("file") or form.get("image")
        if up is None or isinstance(up, str):
            raise HTTPException(422, "Send the picture as the 'file' field")
        data = await up.read(SCREEN_MAX_BYTES + 1)
    elif ctype.startswith("application/json"):
        try:
            body = await request.json()
            raw = str(body.get("image_b64") or "")
        except (ValueError, AttributeError) as e:
            raise HTTPException(422, "Send {\"image_b64\": \"...\"}") from e
        if raw.startswith("data:") and "," in raw:
            raw = raw.split(",", 1)[1]
        if len(raw) > SCREEN_MAX_BYTES * 4 // 3 + 8:
            raise HTTPException(413, "The picture is larger than 5 MB")
        try:
            data = base64.b64decode(raw, validate=True)
        except (ValueError, binascii.Error) as e:
            raise HTTPException(422, "image_b64 is not base64") from e
    else:
        data = (await request.body())[: SCREEN_MAX_BYTES + 1]
    if not data:
        raise HTTPException(422, "No picture received")
    if len(data) > SCREEN_MAX_BYTES:
        raise HTTPException(413, "The picture is larger than 5 MB")
    mime = _image_type(data)
    if mime is None:
        raise HTTPException(415, "Send a PNG, JPEG or WebP picture")
    session.set_screen_image(data, mime)
    return {"received": True, "bytes": len(data)}


@router.get("/commands")
async def slash_commands() -> dict[str, Any]:
    """The slash commands for the meeting chat and the app's Ask boxes (see app.agent.commands)."""
    from ..agent.commands import as_dicts
    return {"commands": as_dicts()}


@router.get("/search")
async def search_meetings(q: str = Query(..., min_length=1, max_length=300), limit: int = Query(20, ge=1, le=100),
                          svc: Services = Depends(services)) -> dict[str, Any]:
    from ..services.meeting_search import search
    return await asyncio.to_thread(search, svc.db, q, limit)


@router.get("/meetings/{meeting_id}/recap-email")
async def recap_email(meeting_id: str, request: Request, svc: Services = Depends(services)) -> dict[str, Any]:
    """Recipients, subject, body and compose links for the user's own mail. Lumi never sends mail."""
    from ..services.owner import current_owner
    from ..services.recap_email import recap_email as build
    m = svc.db.get_meeting(meeting_id)
    if m is None:
        raise HTTPException(404, "Meeting not found")
    attendees: list[str] = [g for g in (m.guests or []) if "@" in str(g)]  # outside attendees from the calendar
    companion = getattr(request.app.state, "companion", None)
    cal = getattr(companion, "calendar", None) if companion is not None else None
    if cal is not None:
        from ..db import as_utc
        try:
            ev = cal.match(app=m.platform, url=m.url or None, title=m.title or None,
                           now=as_utc(m.started_at or m.created_at))
        except Exception:  # noqa: BLE001 - no calendar match: no attendees, never invented ones
            ev = None
        if ev is not None:
            attendees = list(getattr(ev, "attendees", []) or []) + attendees
    owner = current_owner(svc)
    return build(m, attendees, owner_email=owner.email if owner else "", owner_name=owner.name if owner else "")


# ------------------------------------------------------------------ assistant playground (no meeting needed)
@router.post("/assistant/ask")
async def playground_ask(body: PlaygroundAsk, svc: Services = Depends(services)) -> dict[str, Any]:
    rt = svc.runtime.current()

    def record(query: str, cached: bool, latency_ms: int, sources: list[dict[str, Any]]) -> None:
        svc.db.add_search(meeting_id=None, query=query[:2000], cached=cached, latency_ms=latency_ms, results=sources)
    agent = MeetingAgent(svc.llm, svc.search, svc.reader, name=rt.assistant.bot_name,
                         search_results=rt.search.results, pages_to_read=rt.search.pages_to_read,
                         activity=ActivityLog(svc.db, svc.bus, None), pipeline=svc.pipeline, record_search=record,
                         search_options=svc.search_options)
    async with svc.llm_slots:
        ans = await agent.answer(body.question, asker="you", language=body.language, force_search=body.force_search)
    return {"answer": ans.text, "spoken": ans.spoken, "sources": ans.sources, "used_search": ans.used_search,
            "grounded": ans.grounded, "action": ans.action, "latency_ms": ans.latency_ms, "error": ans.error}


@router.post("/assistant/translate")
async def playground_translate(body: TranslateBody, svc: Services = Depends(services)) -> dict[str, str]:
    agent = MeetingAgent(svc.llm, None, None, activity=ActivityLog(svc.db, svc.bus, None))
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
    if not meeting or len(meeting) > 64:
        await ws.close(code=4400)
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

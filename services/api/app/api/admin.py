"""Settings, models, history (searches, sources, activity), stats and data management."""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ValidationError

from ..db import as_utc
from ..llm.ollama_admin import OllamaAdminError
from ..services.container import Services, voices_dir
from ..services.manager import SessionManager
from .deps import manager, require_token, services

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api", dependencies=[Depends(require_token)])

WHISPER_MODELS = ["tiny", "tiny.en", "base", "base.en", "small", "small.en", "medium", "medium.en", "large-v3",
                  "large-v3-turbo", "distil-large-v3"]
MAX_SETTINGS_BYTES = 100_000  # guests.team_names can hold a few hundred names


# ------------------------------------------------------------------ settings
@router.get("/settings")
async def get_settings(svc: Services = Depends(services)) -> dict[str, Any]:
    return svc.runtime.as_dict()


@router.put("/settings")
async def put_settings(request: Request, patch: dict[str, Any] = Body(...),
                       svc: Services = Depends(services)) -> Any:
    if int(request.headers.get("content-length") or 0) > MAX_SETTINGS_BYTES:
        raise HTTPException(413, "Settings update too large")
    try:
        new = svc.runtime.update(patch)
    except ValidationError as e:
        errors = [{"loc": list(err.get("loc", ())), "msg": err.get("msg", ""), "type": err.get("type", "")}
                  for err in e.errors()]
        return JSONResponse({"detail": errors}, status_code=422)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    log.info("runtime settings updated: %s", ", ".join(sorted(patch)))
    return new.model_dump()


# ------------------------------------------------------------------ models
class PullBody(BaseModel):
    name: str = Field(..., min_length=1, max_length=200, pattern=r"^[\w.:/@+-]+$")


@router.get("/models")
async def list_models(svc: Services = Depends(services)) -> dict[str, Any]:
    rt = svc.runtime.current()
    llm: dict[str, Any] = {"current": rt.models.llm_model, "available": []}
    if svc.settings.llm_backend == "llamacpp":
        # the desktop runtime: the downloaded GGUF files (installed with /api/setup/install)
        current = svc.chat_model_path()
        llm["current"] = current.name if current else ""
        llm["backend"] = "llamacpp"
        for p in sorted((svc.settings.models_dir / "llm").glob("*.gguf")):
            st = p.stat()
            llm["available"].append({"name": p.name, "size": st.st_size,
                                     "modified_at": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat()})
    else:
        try:
            llm["available"] = await svc.ollama.tags() if svc.ollama else []
        except OllamaAdminError as e:
            llm["error"] = str(e)
    vdir = voices_dir(svc.settings)
    try:
        voices = sorted(p.stem for p in vdir.glob("*.onnx")) if vdir.is_dir() else []
    except OSError:
        voices = []
    return {
        "llm": llm,
        "embedding": {"current": rt.models.embedding_model},
        "whisper": {"current": rt.models.whisper_model, "device": rt.models.whisper_device, "options": WHISPER_MODELS},
        "tts": {"current": rt.models.piper_voice if rt.models.tts_backend == "piper" else rt.models.tts_backend,
                "backend": rt.models.tts_backend, "voices": voices},
        "pulls": list(svc.model_pulls.values()),
    }


@router.post("/models/pull", status_code=202)
async def pull_model(body: PullBody, request: Request, svc: Services = Depends(services)) -> dict[str, Any]:
    if svc.settings.llm_backend == "llamacpp":
        raise HTTPException(409, "Models are installed by the app's setup (POST /api/setup/install)")
    current = svc.model_pulls.get(body.name)
    if current and current.get("status") not in ("success", "error"):
        return {"started": False, "detail": "already in progress"}
    state = {"name": body.name, "status": "starting", "completed": 0, "total": 0}
    svc.model_pulls[body.name] = state
    svc.bus.publish("", "model_pull", dict(state))
    tasks: set = request.app.state.background
    t = asyncio.create_task(_pull(svc, body.name), name=f"pull-{body.name}")
    tasks.add(t)
    t.add_done_callback(tasks.discard)
    return {"started": True}


async def _pull(svc: Services, name: str) -> None:
    state = svc.model_pulls[name]
    last = 0.0
    try:
        async for item in svc.ollama.pull(name):
            status = str(item.get("status", ""))[:200]
            changed = status != state["status"]
            state.update(status=status, completed=int(item.get("completed") or state.get("completed") or 0),
                         total=int(item.get("total") or state.get("total") or 0))
            now = time.monotonic()
            if changed or now - last >= 0.5:
                last = now
                svc.bus.publish("", "model_pull", dict(state))
        if state["status"] != "success":
            state["status"] = "success"
    except OllamaAdminError as e:
        state.update(status="error", error=str(e))
    except Exception as e:  # noqa: BLE001
        state.update(status="error", error=type(e).__name__)
    svc.bus.publish("", "model_pull", dict(state))


# ------------------------------------------------------------------ history
@router.get("/searches")
async def list_searches(meeting_id: str | None = Query(None, max_length=32), limit: int = Query(50, ge=1, le=500),
                        svc: Services = Depends(services)) -> list[dict[str, Any]]:
    return [r.to_dict() for r in svc.db.searches(meeting_id, limit)]


@router.get("/sources")
async def list_sources(meeting_id: str | None = Query(None, max_length=32), limit: int = Query(100, ge=1, le=1000),
                       svc: Services = Depends(services)) -> list[dict[str, Any]]:
    """Every web source cited in answers, with how often and in which meetings."""
    agg: dict[str, dict[str, Any]] = {}
    for it in svc.db.all_interactions(meeting_id):
        if it.status in ("suggested", "dismissed"):
            continue
        at = as_utc(it.created_at)
        for src in it.sources or []:
            url = src.get("url")
            if not url:
                continue
            row = agg.setdefault(url, {"url": url, "title": src.get("title", ""), "domain": src.get("domain", ""),
                                       "times_cited": 0, "last_cited_at": None, "meetings": []})
            row["times_cited"] += 1
            if at and (row["last_cited_at"] is None or at > row["last_cited_at"]):
                row["last_cited_at"] = at
            if it.meeting_id not in row["meetings"]:
                row["meetings"].append(it.meeting_id)
    rows = sorted(agg.values(), key=lambda r: (r["times_cited"], r["last_cited_at"] or 0), reverse=True)[:limit]
    for r in rows:
        r["last_cited_at"] = r["last_cited_at"].astimezone(timezone.utc).isoformat() if r["last_cited_at"] else None
    return rows


@router.get("/activity")
async def list_activity(meeting_id: str | None = Query(None, max_length=32), limit: int = Query(100, ge=1, le=1000),
                        svc: Services = Depends(services)) -> list[dict[str, Any]]:
    return [a.to_dict() for a in svc.db.activity(meeting_id, limit)]


@router.get("/stats")
async def stats(svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    out = svc.db.stats()
    out["meetings_live"] = mgr.live_count()
    return out


# ------------------------------------------------------------------ data
@router.delete("/data")
async def delete_all_data(confirm: bool = Query(False), svc: Services = Depends(services),
                          mgr: SessionManager = Depends(manager)) -> dict[str, int]:
    """Delete every meeting, transcript, answer, search, activity entry and semantic memory.
    Runtime settings are kept. Live meetings must be stopped first."""
    if not confirm:
        raise HTTPException(400, "Add ?confirm=true to delete all data")
    if mgr.sessions:
        raise HTTPException(409, "Stop all running meetings before deleting all data")
    n = svc.db.delete_everything()
    svc.db.put_settings({"share_log": {}})  # what was shared where (the connections are kept, like settings)
    if svc.cache is not None:
        await svc.cache.clear()
    log.info("all meeting data deleted (%d meetings)", n)
    return {"deleted_meetings": n}

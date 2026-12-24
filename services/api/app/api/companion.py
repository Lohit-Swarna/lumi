"""Desktop companion: meetings noticed by the desktop app, the extension or the calendar (interfaces.md v2)."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from ..companion.service import CompanionError, CompanionService
from ..runtime_settings import EVENT_KEY
from .deps import require_token

router = APIRouter(prefix="/api/companion", dependencies=[Depends(require_token)])

App = Literal["google_meet", "teams", "zoom", "webex", "slack", "other"]


class DetectionBody(BaseModel):
    source: Literal["desktop", "extension", "calendar"] = "desktop"
    app: App = "other"
    title: str = Field("", max_length=300)
    url: str = Field("", max_length=2000)
    started_at: str | None = Field(None, max_length=40)


class RespondBody(BaseModel):
    action: Literal["join", "decline", "always_app", "never_app", "snooze"]
    mode: Literal["auto", "listen_local", "participant_bot"] | None = None
    snooze_minutes: int | None = Field(None, ge=1, le=7 * 24 * 60)


def companion(request: Request) -> CompanionService:
    return request.app.state.companion


@router.post("/detections")
async def report_detection(body: DetectionBody, svc: CompanionService = Depends(companion)) -> dict[str, Any]:
    url = body.url.strip()
    if url and not url.lower().startswith(("http://", "https://")):
        raise HTTPException(422, "url must be an http(s) link")
    return await svc.report(source=body.source, app=body.app, title=body.title, url=url, started_at=body.started_at)


@router.get("/detections")
async def list_detections(active: bool = Query(False), svc: CompanionService = Depends(companion)) -> list[dict[str, Any]]:
    return svc.list(active=active)


@router.post("/detections/{detection_id}/respond")
async def respond(detection_id: str, body: RespondBody, svc: CompanionService = Depends(companion)) -> dict[str, Any]:
    try:
        return await svc.respond(detection_id, body.action, body.mode, body.snooze_minutes)
    except KeyError as e:
        raise HTTPException(404, "Detection not found") from e
    except CompanionError as e:
        raise HTTPException(422, str(e)) from e


class EventChoiceBody(BaseModel):
    lumi: Literal["auto", "join", "skip"]


@router.get("/calendar")
async def calendar_status(svc: CompanionService = Depends(companion)) -> dict[str, Any]:
    """Which calendars could be read and which meetings are coming up (calendar links are not returned).
    ``upcoming``: every meeting with a link that has not ended (about two days ahead), with ``key``,
    ``attendees``, ``has_guests`` and Lumi's per-event choice ``lumi`` (auto | join | skip)."""
    return svc.calendar_status()


@router.post("/calendar/refresh")
async def calendar_refresh(svc: CompanionService = Depends(companion)) -> dict[str, Any]:
    if svc.calendar is not None:
        await svc.calendar.refresh()
    return svc.calendar_status()


@router.put("/calendar/events/{key}")
async def set_event_choice(key: str, body: EventChoiceBody, svc: CompanionService = Depends(companion)) -> dict[str, Any]:
    if not EVENT_KEY.match(key):
        raise HTTPException(422, "Not a calendar event key")
    try:
        return svc.set_event_choice(key, body.lumi)
    except KeyError as e:
        raise HTTPException(404, "No such meeting on your calendar") from e
    except CompanionError as e:
        raise HTTPException(422, str(e)) from e

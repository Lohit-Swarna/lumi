"""Sharing (docs/integrations/sharing.md): connections in Settings > Sharing, and a preview-then-send
share of one meeting. Full access token only: these paths are not in the extension's scope."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ..services.container import Services
from ..sharing import ShareError, SharingService
from .deps import require_token, services

router = APIRouter(prefix="/api", dependencies=[Depends(require_token)])


class ConnectBody(BaseModel):
    values: dict[str, str] = Field(default_factory=dict)


class ShareBody(BaseModel):
    target: str = Field(..., min_length=1, max_length=30)
    include: dict[str, bool] | None = None
    item_ids: list[str] | None = Field(None, max_length=200)
    preview_id: str = Field("", max_length=64)


def sharing(request: Request, svc: Services = Depends(services)) -> SharingService:
    state = request.app.state
    s = getattr(state, "sharing", None)
    if s is None:
        s = SharingService(svc.db, svc.settings.data_dir, transport=getattr(state, "share_transport", None))
        state.sharing = s
    return s


def _fail(e: ShareError) -> HTTPException:
    return HTTPException(e.status, e.message)


def _meeting(svc: Services, meeting_id: str) -> Any:
    m = svc.db.get_meeting(meeting_id)
    if m is None:
        raise HTTPException(404, "Meeting not found")
    return m


@router.get("/sharing/connections")
async def list_connections(sh: SharingService = Depends(sharing)) -> dict[str, Any]:
    return {"connections": sh.connections()}


@router.put("/sharing/connections/{provider}")
async def connect(provider: str, body: ConnectBody, sh: SharingService = Depends(sharing)) -> dict[str, Any]:
    try:
        return sh.connect(provider, body.values)
    except ShareError as e:
        raise _fail(e) from None


@router.delete("/sharing/connections/{provider}", status_code=204)
async def disconnect(provider: str, sh: SharingService = Depends(sharing)) -> Response:
    try:
        sh.disconnect(provider)
    except ShareError as e:
        raise _fail(e) from None
    return Response(status_code=204)


@router.post("/sharing/connections/{provider}/test")
async def test_connection(provider: str, sh: SharingService = Depends(sharing)) -> dict[str, Any]:
    try:
        return {"ok": True, "message": await sh.test(provider)}
    except ShareError as e:
        return {"ok": False, "message": e.message}


@router.post("/meetings/{meeting_id}/share/preview")
async def share_preview(meeting_id: str, body: ShareBody, svc: Services = Depends(services),
                        sh: SharingService = Depends(sharing)) -> dict[str, Any]:
    try:
        return sh.preview(_meeting(svc, meeting_id), body.target, body.include, body.item_ids)
    except ShareError as e:
        raise _fail(e) from None


@router.post("/meetings/{meeting_id}/share")
async def share(meeting_id: str, body: ShareBody, svc: Services = Depends(services),
                sh: SharingService = Depends(sharing)) -> dict[str, Any]:
    try:
        return await sh.send(_meeting(svc, meeting_id), body.target, body.preview_id, body.include, body.item_ids)
    except ShareError as e:
        raise _fail(e) from None


@router.get("/meetings/{meeting_id}/shares")
async def share_history(meeting_id: str, svc: Services = Depends(services),
                        sh: SharingService = Depends(sharing)) -> dict[str, Any]:
    _meeting(svc, meeting_id)
    return {"shares": sh.history(meeting_id)}

"""``/api/account`` (interfaces.md v4, "Accounts and sign-in"). Needs the full API token: the extension
token cannot read or change the account."""
from __future__ import annotations

import asyncio
import logging
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator

from ..api.deps import manager, require_token, services
from ..services.container import Services
from ..services.manager import SessionManager
from .service import reset_runtime_settings

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/account", dependencies=[Depends(require_token)])


class CalendarIn(BaseModel):
    provider: Literal["google", "microsoft"]
    access_token: str = Field(..., min_length=1, max_length=8192)
    expires_at: datetime


class AccountIn(BaseModel):
    provider: Literal["google", "github", "microsoft", "claude"]
    sub: str = Field(..., min_length=1, max_length=255)
    email: str = Field("", max_length=320)
    name: str = Field("", max_length=200)
    picture: str = Field("", max_length=2000)
    calendar: CalendarIn | None = None

    @field_validator("picture")
    @classmethod
    def _picture(cls, v: str) -> str:
        return v if v.startswith("https://") else ""  # only a web picture; nothing local or scriptable

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        v = v.strip()
        return v if ("@" in v and " " not in v) else ""


class DeleteAllBody(BaseModel):
    models: bool = False


@router.put("")
async def put_account(body: AccountIn, svc: Services = Depends(services)) -> dict[str, Any]:
    if body.calendar is not None and body.calendar.provider != body.provider:
        raise HTTPException(422, "The calendar belongs to another account")
    cal = body.calendar.model_dump() if body.calendar else None
    account = svc.account.set(body.model_dump(exclude={"calendar"}), cal)
    return {"account": account}


@router.get("")
async def get_account(svc: Services = Depends(services)) -> dict[str, Any]:
    return {"account": svc.account.current(), "calendar": svc.account.calendar_status()}


@router.delete("", status_code=204)
async def delete_account(svc: Services = Depends(services)) -> Response:
    svc.account.clear()
    return Response(status_code=204)


def _remove_dir(path: Path, data_dir: Path) -> None:
    """Delete a folder of downloaded files, only ever inside the data folder."""
    try:
        path = path.resolve()
        root = data_dir.resolve()
    except OSError:
        return
    if path == root or root not in path.parents or not path.exists():
        return
    shutil.rmtree(path, ignore_errors=True)


@router.post("/delete-all-data", status_code=204)
async def delete_all_data(request: Request, body: DeleteAllBody | None = Body(None),
                          svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> Response:
    """"Delete all my data": every meeting, transcript, note, artifact, memory, search and detection;
    runtime settings back to defaults; the account forgotten. Downloaded models are kept unless
    ``{"models": true}``. Running meetings are stopped first."""
    models = bool(body and body.models)
    for mid in list(mgr.sessions):
        try:
            await asyncio.wait_for(mgr.stop(mid), timeout=20)
        except Exception:  # noqa: BLE001 - deleting must not stop at a meeting that won't end cleanly
            log.warning("a meeting did not stop cleanly before deleting all data")
    for task in [t for t in mgr.tasks.values() if not t.done()]:
        try:
            await asyncio.wait_for(asyncio.shield(task), timeout=10)
        except Exception:  # noqa: BLE001
            task.cancel()
    n = svc.db.delete_everything()
    if svc.cache is not None:
        await svc.cache.clear()
    companion = getattr(request.app.state, "companion", None)
    if companion is not None:
        companion.detections.clear()
    reset_runtime_settings(svc.runtime)
    svc.account.clear()
    from ..sharing import SharingService
    sharing = getattr(request.app.state, "sharing", None) or SharingService(svc.db, svc.settings.data_dir)
    sharing.clear()  # sharing connections (keys, webhook addresses) and the share history
    if models:
        if svc.setup is not None:
            await svc.setup.cancel()
        if svc.local_runtime is not None:
            try:
                await svc.local_runtime.stop()
            except Exception:  # noqa: BLE001
                log.warning("the local model did not stop cleanly")
        data_dir = Path(svc.settings.data_dir)
        if svc.setup is not None:
            _remove_dir(Path(svc.setup.dir), data_dir)
        _remove_dir(data_dir / "whisper", data_dir)
    log.info("all data deleted (%d meetings%s)", n, ", models too" if models else "")
    return Response(status_code=204)

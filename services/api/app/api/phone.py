"""Phone reading settings on the main API (127.0.0.1 only, full API token): turn it on or off, show a
pairing code, list and remove paired phones (interfaces.md, "Phone")."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from .deps import require_token

router = APIRouter(prefix="/api/phone", dependencies=[Depends(require_token)])


class PhoneBody(BaseModel):
    enabled: bool


def _access(request: Request):  # noqa: ANN202
    return request.app.state.phone


@router.get("")
async def phone_status(request: Request) -> dict[str, Any]:
    return _access(request).status()


@router.put("")
async def phone_set(body: PhoneBody, request: Request) -> dict[str, Any]:
    access = _access(request)
    try:
        await access.set_enabled(body.enabled)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    return access.status()


@router.post("/pairings", status_code=201)
async def phone_pairing(request: Request) -> dict[str, Any]:
    try:
        return _access(request).new_pairing()
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@router.delete("/devices/{device_id}")
async def phone_remove(device_id: str, request: Request) -> dict[str, Any]:
    access = _access(request)
    if not access.store.remove_device(device_id):
        raise HTTPException(404, "That phone isn't paired")
    return access.status()


@router.delete("/devices")
async def phone_remove_all(request: Request) -> dict[str, Any]:
    access = _access(request)
    access.store.remove_all()
    return access.status()

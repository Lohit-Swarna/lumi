"""Password login (signed session tokens). These routes need no token themselves."""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..services.container import Services

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth")


class LoginBody(BaseModel):
    password: str = Field(..., min_length=1, max_length=512)


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.get("/status")
async def auth_status(request: Request) -> dict[str, Any]:
    svc: Services = request.app.state.services
    return {"auth_required": svc.auth.auth_required, "password_login": svc.auth.password_login}


@router.post("/login")
async def login(body: LoginBody, request: Request) -> dict[str, Any]:
    svc: Services = request.app.state.services
    if not svc.auth.password_login:
        raise HTTPException(404, "Password login is not enabled (set MA_ADMIN_PASSWORD)")
    key = _client(request)
    wait = svc.auth.limiter.retry_after(key)
    if wait:
        raise HTTPException(429, "Too many failed login attempts; try again later", headers={"Retry-After": str(wait)})
    if not svc.auth.check_password(body.password):
        svc.auth.limiter.failed(key)
        log.warning("failed login attempt from %s", key)
        raise HTTPException(401, "Wrong password")
    svc.auth.limiter.reset(key)
    token, exp = svc.auth.issue()
    return {"token": token, "expires_at": datetime.fromtimestamp(exp, timezone.utc).isoformat()}

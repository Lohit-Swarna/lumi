from __future__ import annotations

import hmac

from fastapi import HTTPException, Request, WebSocket, status

from ..services.container import Services
from ..services.manager import SessionManager


def services(request: Request) -> Services:
    return request.app.state.services


def manager(request: Request) -> SessionManager:
    return request.app.state.manager


def _token_ok(expected: str, given: str | None) -> bool:
    return bool(given) and hmac.compare_digest(expected.encode(), given.encode())


def require_token(request: Request) -> None:
    expected = request.app.state.services.settings.api_token
    if not expected:
        return
    header = request.headers.get("authorization", "")
    given = header[7:] if header.lower().startswith("bearer ") else request.query_params.get("token")
    if not _token_ok(expected, given):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing or invalid API token")


def ws_token_ok(ws: WebSocket) -> bool:
    expected = ws.app.state.services.settings.api_token
    return not expected or _token_ok(expected, ws.query_params.get("token"))

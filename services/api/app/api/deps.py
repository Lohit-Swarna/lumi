from __future__ import annotations

from fastapi import HTTPException, Request, WebSocket, status

from ..services.container import Services
from ..services.manager import SessionManager


def services(request: Request) -> Services:
    return request.app.state.services


def manager(request: Request) -> SessionManager:
    return request.app.state.manager


def _given(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip()
    return request.query_params.get("token")


def require_token(request: Request) -> None:
    """Accepts the API token (``MA_API_TOKEN``) or a session token from ``/api/auth/login``."""
    svc: Services = request.app.state.services
    if not svc.auth.check(_given(request), request.method, request.url.path):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing or invalid token",
                            headers={"WWW-Authenticate": "Bearer"})


def ws_token_ok(ws: WebSocket) -> bool:
    svc: Services = ws.app.state.services
    header = ws.headers.get("authorization", "")
    given = header[7:].strip() if header.lower().startswith("bearer ") else ws.query_params.get("token")
    return svc.auth.check(given, "GET", ws.url.path)

"""FastAPI application entry point: ``uvicorn app.main:app``."""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse

from .api.routes import router, ws_router
from .config import Settings, get_settings
from .services.container import Services, build_services
from .services.manager import SessionManager

MOCK_DIR = Path(__file__).parent / "meetings" / "mock"


def create_app(settings: Settings | None = None, services: Services | None = None, bot_factory=None) -> FastAPI:
    settings = settings or (services.settings if services else get_settings())
    logging.basicConfig(level=os.environ.get("MA_LOG_LEVEL", "INFO"),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        svc = services or build_services(settings)
        app.state.services = svc
        app.state.manager = SessionManager(svc, bot_factory)
        app.state.manager.recover()
        yield
        await app.state.manager.shutdown()
        await svc.aclose()

    app = FastAPI(title=settings.app_name, version="1.0.0", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"])
    app.include_router(router)
    app.include_router(ws_router)

    # Bundled mock meetings: a local stand-in for Meet/Teams used by the end-to-end tests and the
    # "Test meeting" button, so the whole pipeline can be tried without a real call.
    @app.get("/mock/meet/{room}", response_class=HTMLResponse, include_in_schema=False)
    async def mock_meet(room: str) -> FileResponse:
        return FileResponse(MOCK_DIR / "meet.html")

    @app.get("/mock/teams/{room}", response_class=HTMLResponse, include_in_schema=False)
    async def mock_teams(room: str) -> FileResponse:
        return FileResponse(MOCK_DIR / "teams.html")

    @app.get("/mock/assets/{name}", include_in_schema=False)
    async def mock_asset(name: str) -> FileResponse:
        path = (MOCK_DIR / "assets" / name).resolve()
        if not path.is_file() or MOCK_DIR not in path.parents:
            from fastapi import HTTPException
            raise HTTPException(404)
        return FileResponse(path)

    _mount_frontend(app)
    return app


def _mount_frontend(app: FastAPI) -> None:
    dist = Path(os.environ.get("MA_FRONTEND_DIST", Path(__file__).resolve().parents[2] / "frontend" / "dist"))
    if not (dist / "index.html").exists():
        return
    index = dist / "index.html"

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str) -> FileResponse:
        target = (dist / path).resolve()
        if path and target.is_file() and dist.resolve() in target.parents:
            return FileResponse(target)
        return FileResponse(index)


app = create_app()

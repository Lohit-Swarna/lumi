"""FastAPI application entry point: ``uvicorn app.main:app``."""
from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse

from .api import admin, auth, companion, diagnostics, extension, phone, sharing, support, workspace
from .api import setup as setup_api
from .api.routes import VERSION, router, ws_router
from .account.api import router as account_router
from .companion.calendar import CalendarWatcher
from .companion.calendar_providers import ProviderCalendar
from .companion.service import CompanionService
from .config import Settings, get_settings
from .logging_setup import configure_logging
from .phone.server import PhoneAccess, default_dist
from .services.container import Services, build_services
from .services.manager import SessionManager
from .services.retention import retention_loop
from .support import crash

MOCK_DIR = Path(__file__).parent / "meetings" / "mock"


def create_app(settings: Settings | None = None, services: Services | None = None, bot_factory=None) -> FastAPI:
    settings = settings or (services.settings if services else get_settings())
    configure_logging(os.environ.get("MA_LOG_LEVEL", settings.log_level), settings.log_format,
                      [settings.api_token, settings.admin_password, settings.secret_key,
                       settings.extension_token])

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        svc = services or build_services(settings)
        app.state.services = svc
        app.state.manager = SessionManager(svc, bot_factory)
        app.state.background = set()
        # opt-in crash reports (app/support/crash.py): recorded on this computer, never sent by Lumi itself
        crashes = crash.CrashStore(svc.settings.data_dir / "crash-reports", engine_version=VERSION,
                                   enabled=lambda: svc.runtime.current().privacy.crash_reports != "off")
        crashes.sync()
        svc.runtime.on_change(lambda _old, _new: crashes.sync())
        crashes.collect_fault_log()
        crashes.enable_fault_log()
        undo_hooks = crash.install_hooks(crashes)
        asyncio.get_running_loop().set_exception_handler(crash.asyncio_handler(crashes))
        app.state.crash_store = crashes
        app.state.manager.recover()
        cfg = svc.settings
        calendar = CalendarWatcher(lambda: svc.runtime.current().companion.calendar_ics_urls,
                                   user_agent=cfg.user_agent, refresh_s=cfg.calendar_refresh_s,
                                   check_s=cfg.calendar_check_s, lead_s=cfg.calendar_lead_s)
        # v4: the signed-in account's Google / Microsoft calendar joins the ICS calendars
        calendar.add_source(ProviderCalendar(svc.account, user_agent=cfg.user_agent))
        svc.account.on_calendar_change(calendar.request_refresh)
        app.state.companion = CompanionService(svc, app.state.manager, calendar)
        app.state.phone = _phone_access(svc)
        await app.state.phone.start_if_enabled()
        loops = [
            asyncio.create_task(retention_loop(svc, lambda: list(app.state.manager.sessions), settings.retention_check_s),
                                name="retention"),
            asyncio.create_task(calendar.run(lambda ev: app.state.companion.on_calendar_event(ev)), name="calendar"),
        ]
        if svc.local_runtime is not None:
            # start the local model in the background when it is downloaded; never block start-up on it
            loops.append(asyncio.create_task(svc.local_runtime.warm_up(), name="llama-warm-up"))
        yield
        for t in loops:
            t.cancel()
        await app.state.companion.calendar.aclose()
        await app.state.phone.stop()
        for t in list(app.state.background):
            t.cancel()
        await app.state.manager.shutdown()
        await svc.aclose()
        asyncio.get_running_loop().set_exception_handler(None)
        undo_hooks()
        crashes.close()

    app = FastAPI(title=settings.app_name, version=VERSION, lifespan=lifespan)
    app.add_middleware(crash.CrashCaptureMiddleware, get_store=lambda: getattr(app.state, "crash_store", None))
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins,
                       allow_origin_regex=settings.cors_origin_regex or None, allow_methods=["*"], allow_headers=["*"])
    app.include_router(auth.router)
    app.include_router(router)
    app.include_router(admin.router)
    app.include_router(extension.router)
    app.include_router(companion.router)
    app.include_router(workspace.router)
    app.include_router(setup_api.router)
    app.include_router(diagnostics.router)
    app.include_router(support.router)
    app.include_router(account_router)
    app.include_router(sharing.router)
    app.include_router(phone.router)
    app.include_router(ws_router)
    app.include_router(extension.ws_router)

    # Bundled mock meetings: a local stand-in for Meet/Teams/Zoom used by the end-to-end tests and the
    # "Test meeting" button, so the whole pipeline can be tried without a real call.
    @app.get("/mock/meet/{room}", response_class=HTMLResponse, include_in_schema=False)
    async def mock_meet(room: str) -> FileResponse:
        return FileResponse(MOCK_DIR / "meet.html")

    @app.get("/mock/teams/{room}", response_class=HTMLResponse, include_in_schema=False)
    async def mock_teams(room: str) -> FileResponse:
        return FileResponse(MOCK_DIR / "teams.html")

    @app.get("/mock/zoom/{room}", response_class=HTMLResponse, include_in_schema=False)
    async def mock_zoom(room: str) -> FileResponse:
        return FileResponse(MOCK_DIR / "zoom.html")

    @app.get("/mock/assets/{name}", include_in_schema=False)
    async def mock_asset(name: str) -> FileResponse:
        path = (MOCK_DIR / "assets" / name).resolve()
        if not path.is_file() or MOCK_DIR not in path.parents:
            from fastapi import HTTPException
            raise HTTPException(404)
        return FileResponse(path)

    _mount_frontend(app)
    return app


def _phone_access(svc: Services) -> PhoneAccess:
    """Phone reading serves the meetings that live on this computer, so it is for the desktop app. On a
    team server people open the server's own address on their phone instead."""
    s = svc.settings
    return PhoneAccess(svc, default_dist(), host=s.phone_host, default_port=s.phone_port, pair_ttl_s=s.phone_pair_ttl_s,
                       available=s.desktop or s.phone_allow_server,
                       unavailable_reason="" if (s.desktop or s.phone_allow_server) else
                       "On a team server, open the server's address on your phone instead.")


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

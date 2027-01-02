"""Call reports for testing Lumi in real calls (see ``app/meetings/calltrace.py`` and docs/testing/live-calls.md).

``GET /api/diagnostics/call-reports`` shows what the meeting bot saw in its recent calls; ``POST
/api/diagnostics/call-reports/save`` writes that to a file in the data folder (``call-reports/``) for the person to
send. Nothing is written or sent anywhere until they ask, and the report holds no audio, transcript, chat text,
names, meeting links or screenshots.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..meetings import calltrace
from ..services.container import Services
from .deps import require_token, services
from .routes import VERSION

router = APIRouter(prefix="/api/diagnostics", dependencies=[Depends(require_token)])


class SaveReport(BaseModel):
    app_version: str = Field("", max_length=40)


def reports_folder(svc: Services) -> Path:
    return Path(svc.settings.data_dir) / "call-reports"


@router.get("/call-reports")
async def call_reports() -> dict[str, Any]:
    return calltrace.build_report(app={"engine_version": VERSION})


@router.post("/call-reports/save")
async def save_call_report(body: SaveReport | None = None, svc: Services = Depends(services)) -> dict[str, Any]:
    app = {"version": (body.app_version if body else ""), "engine_version": VERSION}
    path = calltrace.save_reports(reports_folder(svc), app=app)
    return {"path": str(path), "folder": str(path.parent), "file": path.name, "calls": len(calltrace.recent())}

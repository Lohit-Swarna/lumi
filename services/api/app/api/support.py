"""Support: crash reports the person chooses to share, and quick fixes (docs/support/crash-reports.md).

Nothing here sends anything anywhere. ``issue_url`` is a GitHub link the person opens and submits themselves.
"""
from __future__ import annotations

import asyncio
import os
import platform
from typing import Any, Literal
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from ..services.container import Services
from ..support import crash
from .deps import require_token, services

router = APIRouter(prefix="/api/support", dependencies=[Depends(require_token)])

RESTART_EXIT_CODE = 75  # the desktop app restarts the engine and does not count this as a crash


def store(request: Request) -> crash.CrashStore:
    s = getattr(request.app.state, "crash_store", None)
    if s is None:
        raise HTTPException(503, "Crash reports are not available yet")
    return s


def _preference(svc: Services) -> str:
    return svc.runtime.current().privacy.crash_reports


def _item(r: dict[str, Any]) -> dict[str, Any]:
    return {**r, "summary": crash.summary(r)}


@router.get("/crash-reports")
async def list_reports(svc: Services = Depends(services), st: crash.CrashStore = Depends(store)) -> dict[str, Any]:
    reports = await asyncio.to_thread(st.list)
    pref = _preference(svc)
    new = [r for r in reports if r["state"] == "new"]
    return {
        "preference": pref,
        # ask once: the first time a crash is waiting and the person hasn't said yes or no
        "ask": pref == "not_asked" and bool(new),
        "offer": pref == "on" and bool(new),
        "reports": [_item(r) for r in reports],
    }


@router.get("/crash-reports/{report_id}")
async def get_report(report_id: str, svc: Services = Depends(services), st: crash.CrashStore = Depends(store)) -> dict[str, Any]:
    r = await asyncio.to_thread(st.get, report_id)
    if r is None:
        raise HTTPException(404, "No such crash report")
    url, whole = crash.issue_url(r, svc.settings.support_repo)
    return {"report": _item(r), "text": crash.render(r), "issue_url": url, "issue_has_everything": whole}


class StateBody(BaseModel):
    state: Literal["new", "sent", "kept"]


@router.post("/crash-reports/{report_id}/state")
async def set_state(report_id: str, body: StateBody, st: crash.CrashStore = Depends(store)) -> dict[str, Any]:
    r = await asyncio.to_thread(st.set_state, report_id, body.state)
    if r is None:
        raise HTTPException(404, "No such crash report")
    return _item(r)


@router.delete("/crash-reports/{report_id}")
async def delete_report(report_id: str, st: crash.CrashStore = Depends(store)) -> dict[str, bool]:
    if not await asyncio.to_thread(st.delete, report_id):
        raise HTTPException(404, "No such crash report")
    return {"deleted": True}


@router.delete("/crash-reports")
async def delete_all(st: crash.CrashStore = Depends(store)) -> dict[str, int]:
    return {"deleted": await asyncio.to_thread(st.clear)}


# ------------------------------------------------------------------ report a problem (no crash)
@router.get("/about")
async def about(request: Request, svc: Services = Depends(services)) -> dict[str, Any]:
    """Facts for a bug report, shown to the person before they post it: versions and the computer, no content."""
    from .routes import VERSION
    s = svc.settings
    facts = {
        "app_version": os.environ.get("LUMI_APP_VERSION", ""),
        "engine_version": VERSION,
        "os": crash.os_name(),
        "os_version": crash.scrub(crash.os_version()),
        "arch": platform.machine(),
        "desktop": s.desktop,
        "setup_ready": bool(getattr(svc.setup, "status", lambda: {})().get("ready", False)) if svc.setup else None,
    }
    text = "\n".join([
        f"- Lumi {facts['app_version'] or 'unknown'}, engine {VERSION}",
        f"- {facts['os']} {facts['os_version']}, {facts['arch']}",
        f"- {'Desktop app' if s.desktop else 'Server'}; first setup {'done' if facts['setup_ready'] else 'not finished'}",
    ])
    params = {"template": "bug_report.yml", "version": facts["app_version"] or VERSION, "computer": text}
    return {**facts, "text": text, "issue_url": f"https://github.com/{s.support_repo}/issues/new?{urlencode(params)}"}


# ------------------------------------------------------------------ quick fixes
@router.post("/restart-engine", status_code=202)
async def restart_engine(request: Request, svc: Services = Depends(services)) -> dict[str, Any]:
    """Quick fix: the engine shuts down cleanly and the desktop app starts it again a second later.
    Only in the desktop app (a server has nobody to start it again)."""
    restart = getattr(request.app.state, "request_restart", None)
    if not svc.settings.desktop or restart is None:
        raise HTTPException(409, "Restarting from here only works in the desktop app")

    async def later() -> None:
        await asyncio.sleep(0.3)  # let this answer reach the dashboard first
        restart()

    task = asyncio.get_running_loop().create_task(later())
    request.app.state.background.add(task)
    task.add_done_callback(request.app.state.background.discard)
    return {"restarting": True}

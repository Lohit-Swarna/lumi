"""First-run setup: the app downloads its own models (interfaces.md v2, "First-run setup")."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel, Field

from ..services.container import Services
from ..setup import SetupError
from .deps import require_token, services

router = APIRouter(prefix="/api/setup", dependencies=[Depends(require_token)])

Component = Literal["llm", "embedding", "whisper", "voice", "vad", "runtime"]


class InstallBody(BaseModel):
    components: list[Component] | None = Field(None, max_length=6)
    profile: Literal["standard", "light"] | None = None


@router.get("/status")
async def setup_status(svc: Services = Depends(services)) -> dict[str, Any]:
    return svc.setup.status()


@router.get("/about")
async def setup_about(svc: Services = Depends(services)) -> dict[str, Any]:
    """Technical names and licences of the downloaded and bundled components (the About screen)."""
    return {"components": svc.setup.about(), "mirror": bool(svc.settings.model_mirror)}


@router.post("/install", status_code=202)
async def setup_install(body: InstallBody | None = Body(None), svc: Services = Depends(services)) -> dict[str, Any]:
    body = body or InstallBody()
    try:
        started = svc.setup.install(body.components, body.profile)
    except SetupError as e:
        raise HTTPException(409, str(e)) from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    if svc.settings.desktop:
        # speech recognition follows the profile (small / base)
        whisper = svc.setup.variant_for("whisper")
        if whisper and svc.runtime.current().models.whisper_model != whisper:
            svc.runtime.update({"models": {"whisper_model": whisper}})
    return {"started": True, "profile": svc.setup.profile, "components": started}


@router.post("/cancel")
async def setup_cancel(svc: Services = Depends(services)) -> dict[str, Any]:
    return {"cancelled": await svc.setup.cancel()}

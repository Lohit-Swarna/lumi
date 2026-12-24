"""v3 "work like Claude Meetings": notes and action items, recaps, docs and whiteboards, tool approvals
and asking about past meetings (interfaces.md, "# v3")."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ..services import workspace
from ..services.approvals import ApprovalError
from ..services.artifacts import VersionConflict
from ..services.container import Services
from ..services.manager import SessionManager
from ..services.recall import MeetingRecall
from .deps import manager, require_token, services

router = APIRouter(prefix="/api", dependencies=[Depends(require_token)])


class NotesBody(BaseModel):
    notes: str = Field(..., max_length=100_000)


class ActionItemBody(BaseModel):
    id: str | None = Field(None, max_length=40)
    text: str = Field(..., min_length=1, max_length=500)
    owner: str = Field("", max_length=120)
    due: str = Field("", max_length=60)
    done: bool = False
    source: Literal["lumi", "you"] | None = None
    edited: bool = False


class ActionItemsBody(BaseModel):
    items: list[ActionItemBody] = Field(..., max_length=200)


class RecapBody(BaseModel):
    post: bool = False


class ArtifactCreate(BaseModel):
    kind: Literal["doc", "whiteboard"]
    request: str = Field(..., min_length=1, max_length=4000)
    title: str = Field("", max_length=200)


class ArtifactUpdate(BaseModel):
    version: int = Field(..., ge=1)
    title: str | None = Field(None, max_length=200)
    content: dict[str, Any] | None = None


class ReviseBody(BaseModel):
    request: str = Field(..., min_length=1, max_length=4000)


class DecisionBody(BaseModel):
    decision: Literal["once", "meeting", "always", "deny"]


class MemoryAskBody(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)
    meeting_ids: list[str] | None = Field(None, max_length=500)
    days: int | None = Field(None, ge=1, le=36500)


def _meeting(svc: Services, meeting_id: str):  # noqa: ANN202
    m = svc.db.get_meeting(meeting_id)
    if m is None:
        raise HTTPException(404, "Meeting not found")
    return m


# ------------------------------------------------------------------ notes and action items
@router.put("/meetings/{meeting_id}/notes")
async def put_notes(meeting_id: str, body: NotesBody, svc: Services = Depends(services),
                    mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    _meeting(svc, meeting_id)
    m = workspace.set_notes(svc, meeting_id, body.notes)
    session = mgr.sessions.get(meeting_id)
    if session is not None and m is not None:
        session.meeting = m
        session.agent.memory.notes = body.notes  # Lumi's context follows the person's corrections
    return m.to_dict()


@router.post("/meetings/{meeting_id}/notes/unlock")
async def unlock_notes(meeting_id: str, svc: Services = Depends(services),
                       mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    _meeting(svc, meeting_id)
    m = workspace.unlock_notes(svc, meeting_id)
    session = mgr.sessions.get(meeting_id)
    if session is not None and m is not None:
        session.meeting = m
    return m.to_dict()


@router.put("/meetings/{meeting_id}/action-items")
async def put_action_items(meeting_id: str, body: ActionItemsBody, svc: Services = Depends(services),
                           mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    _meeting(svc, meeting_id)
    sent = [i.model_dump(exclude_none=True) for i in body.items]
    m, removed = workspace.save_person_items(svc, meeting_id, sent)
    session = mgr.sessions.get(meeting_id)
    if session is not None and m is not None:
        session.meeting = m
        session.forget_items(removed)
    return {"items": list(m.action_items or []) if m else []}


@router.post("/meetings/{meeting_id}/recap")
async def recap(meeting_id: str, body: RecapBody | None = None, svc: Services = Depends(services),
                mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    body = body or RecapBody()
    m = _meeting(svc, meeting_id)
    session = mgr.sessions.get(meeting_id)
    if session is None:  # the meeting is over: its stored notes and items; nothing can be posted
        return {"text": workspace.recap_text(m.running_summary, list(m.action_items or [])), "posted": False}
    text, posted, _it = await session.share_recap(post=body.post, asker="Dashboard", channel="dashboard",
                                                  explicit=True)
    return {"text": text, "posted": posted}


# ------------------------------------------------------------------ artifacts
@router.get("/meetings/{meeting_id}/artifacts")
async def list_artifacts(meeting_id: str, svc: Services = Depends(services)) -> dict[str, Any]:
    _meeting(svc, meeting_id)
    return {"artifacts": svc.artifacts.list(meeting_id)}


@router.post("/meetings/{meeting_id}/artifacts", status_code=202)
async def create_artifact(meeting_id: str, body: ArtifactCreate, svc: Services = Depends(services),
                          mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    m = _meeting(svc, meeting_id)
    session = mgr.sessions.get(meeting_id)
    context = session.agent.memory.context(svc.settings.llm_context_chars // 2) if session else None
    return svc.artifacts.create(meeting_id, body.kind, body.request, title=body.title, requested_by="Dashboard",
                                context=context, language=m.language, bot_name=m.bot_name)


@router.get("/artifacts/{artifact_id}")
async def get_artifact(artifact_id: str, svc: Services = Depends(services)) -> dict[str, Any]:
    art = svc.artifacts.get(artifact_id)
    if art is None:
        raise HTTPException(404, "Artifact not found")
    return art


@router.put("/artifacts/{artifact_id}")
async def update_artifact(artifact_id: str, body: ArtifactUpdate, svc: Services = Depends(services)) -> dict[str, Any]:
    try:
        return svc.artifacts.update(artifact_id, body.version, title=body.title, content=body.content)
    except KeyError as e:
        raise HTTPException(404, "Artifact not found") from e
    except VersionConflict as e:
        raise HTTPException(409, {"message": "Someone changed this since you opened it", "current": e.current}) from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@router.post("/artifacts/{artifact_id}/revise", status_code=202)
async def revise_artifact(artifact_id: str, body: ReviseBody, svc: Services = Depends(services),
                          mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    art = svc.artifacts.get(artifact_id)
    if art is None:
        raise HTTPException(404, "Artifact not found")
    m = _meeting(svc, art["meeting_id"])
    session = mgr.sessions.get(m.id)
    context = session.agent.memory.context(svc.settings.llm_context_chars // 2) if session else None
    try:
        return svc.artifacts.revise(artifact_id, body.request, requested_by="Dashboard", context=context,
                                    language=m.language, bot_name=m.bot_name)
    except KeyError as e:
        raise HTTPException(404, "Artifact not found") from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@router.delete("/artifacts/{artifact_id}", status_code=204)
async def delete_artifact(artifact_id: str, svc: Services = Depends(services)) -> Response:
    if not svc.artifacts.delete(artifact_id):
        raise HTTPException(404, "Artifact not found")
    return Response(status_code=204)


# ------------------------------------------------------------------ tool approvals
@router.get("/meetings/{meeting_id}/tool-approvals")
async def list_tool_approvals(meeting_id: str, svc: Services = Depends(services),
                              mgr: SessionManager = Depends(manager)) -> list[dict[str, Any]]:
    _meeting(svc, meeting_id)
    session = mgr.sessions.get(meeting_id)
    return session.approvals.pending() if session else []


@router.post("/meetings/{meeting_id}/tool-approvals/{approval_id}")
async def decide_tool_approval(meeting_id: str, approval_id: str, body: DecisionBody,
                               svc: Services = Depends(services), mgr: SessionManager = Depends(manager)) -> dict[str, Any]:
    _meeting(svc, meeting_id)
    session = mgr.sessions.get(meeting_id)
    if session is None:
        raise HTTPException(404, "Approval not found (the meeting is not running)")
    try:
        return {"approval": session.decide_tool(approval_id, body.decision)}
    except KeyError as e:
        raise HTTPException(404, "Approval not found") from e
    except ApprovalError as e:
        raise HTTPException(409, str(e)) from e


# ------------------------------------------------------------------ ask your meetings
@router.post("/memory/ask")
async def memory_ask(body: MemoryAskBody, svc: Services = Depends(services)) -> dict[str, Any]:
    return await MeetingRecall(svc).ask(body.question.strip(), body.meeting_ids, body.days)

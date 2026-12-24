"""Artifacts (docs and whiteboards) of a meeting: storage, versions and background drafting.

interfaces.md v3, "Artifacts". An artifact is created with ``status: drafting``; Lumi drafts it from the
conversation in the background and marks it ``ready`` (or ``failed`` with ``error``). Every change bumps
``version``; saves by people must name the version they edited (optimistic locking), so a person's edit
and a revision by Lumi never silently overwrite each other. Every create and update is published as an
``artifact`` event ``{"artifact": {...}}``.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from ..agent.activity import ActivityLog
from ..agent.artifacts import ArtifactAgent, clean_content, empty_content, title_from_request
from ..agent.memory import MeetingMemory
from ..llm.base import LLMError

log = logging.getLogger(__name__)


class VersionConflict(Exception):
    def __init__(self, current: dict[str, Any]):
        super().__init__("version conflict")
        self.current = current


class ArtifactService:
    def __init__(self, services):  # noqa: ANN001
        self.s = services
        self._tasks: set[asyncio.Task] = set()

    # ------------------------------------------------------------------ reads
    def list(self, meeting_id: str) -> list[dict[str, Any]]:
        return [a.to_dict() for a in self.s.db.artifacts(meeting_id)]

    def get(self, artifact_id: str) -> dict[str, Any] | None:
        a = self.s.db.get_artifact(artifact_id)
        return a.to_dict() if a else None

    def _publish(self, art: dict[str, Any]) -> None:
        self.s.bus.publish(art["meeting_id"], "artifact", {"artifact": art})

    # ------------------------------------------------------------------ writes
    def create(self, meeting_id: str, kind: str, request: str, *, title: str = "", requested_by: str = "",
               context: str | None = None, language: str = "", bot_name: str = "Lumi") -> dict[str, Any]:
        """Store a new artifact (``drafting``) and start drafting it in the background."""
        title = " ".join((title or "").split())[:200]
        a = self.s.db.add_artifact(meeting_id, kind=kind, request=request[:4000], requested_by=requested_by[:120],
                                   title=title or title_from_request(kind, request), status="drafting", version=1,
                                   error="", content=empty_content(kind))
        art = a.to_dict()
        self._publish(art)
        self._spawn(self._draft(art, request, requested_by, context, language, bot_name, keep_title=bool(title),
                                current=None))
        return art

    def revise(self, artifact_id: str, request: str, *, requested_by: str = "", context: str | None = None,
               language: str = "", bot_name: str = "Lumi") -> dict[str, Any]:
        a = self.s.db.get_artifact(artifact_id)
        if a is None:
            raise KeyError(artifact_id)
        if a.status == "drafting":
            raise ValueError("Lumi is still working on this; try again when it is ready")
        current = a.to_dict()["content"]
        a, _ = self.s.db.update_artifact(artifact_id, status="drafting", error="")
        assert a is not None
        art = a.to_dict()
        self._publish(art)
        self._spawn(self._draft(art, request, requested_by, context, language, bot_name, keep_title=True,
                                current=current))
        return art

    def update(self, artifact_id: str, version: int, *, title: str | None = None,
               content: dict[str, Any] | None = None) -> dict[str, Any]:
        """A person's save. Raises KeyError, ValueError (bad content) or VersionConflict."""
        a = self.s.db.get_artifact(artifact_id)
        if a is None:
            raise KeyError(artifact_id)
        fields: dict[str, Any] = {}
        if title is not None:
            t = " ".join(title.split())[:200]
            if not t:
                raise ValueError("title must not be blank")
            fields["title"] = t
        if content is not None:
            fields["content"] = clean_content(a.kind, content)
        a, ok = self.s.db.update_artifact(artifact_id, expect_version=version, **fields)
        if a is None:
            raise KeyError(artifact_id)
        if not ok:
            raise VersionConflict(a.to_dict())
        art = a.to_dict()
        self._publish(art)
        return art

    def delete(self, artifact_id: str) -> bool:
        a = self.s.db.get_artifact(artifact_id)
        if a is None:
            return False
        meeting_id = a.meeting_id
        ok = self.s.db.delete_artifact(artifact_id)
        if ok:
            self.s.bus.publish(meeting_id, "artifact", {"artifact": {**a.to_dict(), "deleted": True}})
        return ok

    # ------------------------------------------------------------------ drafting
    def _spawn(self, coro) -> None:  # noqa: ANN001
        t = asyncio.create_task(coro)
        self._tasks.add(t)
        t.add_done_callback(self._tasks.discard)

    def stored_context(self, meeting_id: str) -> str:
        """Context for a meeting without a live session: notes plus the end of the transcript."""
        m = self.s.db.get_meeting(meeting_id)
        memory = MeetingMemory(self.s.settings.llm_context_chars)
        for seg in self.s.db.segments(meeting_id):
            memory.add(seg.speaker, seg.text, seg.source)
        memory.notes = m.running_summary if m else ""
        return memory.context(self.s.settings.llm_context_chars // 2)

    async def _draft(self, art: dict[str, Any], request: str, asker: str, context: str | None, language: str,
                     bot_name: str, *, keep_title: bool, current: dict[str, Any] | None) -> None:
        aid, version = art["id"], art["version"]
        activity = ActivityLog(self.s.db, self.s.bus, art["meeting_id"])
        agent = ArtifactAgent(self.s.llm, bot_name=bot_name, activity=activity)
        try:
            ctx = context if context is not None else self.stored_context(art["meeting_id"])
            async with self.s.llm_slots:
                title, content = await agent.draft(art["kind"], request, ctx, asker=asker, language=language,
                                                   current=current)
        except asyncio.CancelledError:
            self.s.db.update_artifact(aid, expect_version=version, status="failed", error="Stopped before it was done")
            raise
        except (LLMError, ValueError) as e:
            self._finish(aid, version, status="failed", error=f"Lumi could not draft this: {e}"[:500])
            return
        except Exception as e:  # noqa: BLE001
            log.warning("artifact drafting failed: %s", e)
            self._finish(aid, version, status="failed", error="Lumi could not draft this.")
            return
        fields: dict[str, Any] = {"status": "ready", "error": "", "content": content}
        if not keep_title and title and art["title"] in ("Meeting doc", "Whiteboard"):
            fields["title"] = title
        self._finish(aid, version, **fields)

    def _finish(self, aid: str, version: int, **fields: Any) -> None:
        a, ok = self.s.db.update_artifact(aid, expect_version=version, **fields)
        if a is None:
            return  # deleted meanwhile
        if not ok:  # someone saved while Lumi was drafting: keep their version, just leave "drafting"
            if a.status != "drafting":
                return
            a, ok = self.s.db.update_artifact(aid, expect_version=a.version, status=fields.get("status", "ready"),
                                              error=fields.get("error", ""))
            if a is None or not ok:
                return
        self._publish(a.to_dict())

    async def wait_idle(self, timeout: float = 30.0) -> None:
        if self._tasks:
            await asyncio.wait(list(self._tasks), timeout=timeout)

    async def aclose(self) -> None:
        for t in list(self._tasks):
            t.cancel()

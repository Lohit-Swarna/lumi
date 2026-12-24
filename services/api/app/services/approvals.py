"""Tool approvals: Lumi asks the owner before it uses a tool (web search) in a meeting.

interfaces.md v3, "Tool approvals". Pending approvals live in memory, per session; the decisions that
last (``meeting``, ``always``) are stored on the meeting (``tool_grants``) and in the runtime settings.

Decisions: ``once`` (this question), ``meeting`` (the rest of this meeting), ``always`` (sets
``tools.web_search = "allow"``), ``deny``. No answer within ``tools.approval_timeout_s`` counts as
``deny`` (the resolved event then says ``expired``).
"""
from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

DECISIONS = ("once", "meeting", "always", "deny")
GRANTING = ("meeting", "always")


class ApprovalError(ValueError):
    pass


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class Approval:
    id: str
    meeting_id: str
    tool: str
    question: str
    query: str
    asker: str
    channel: str
    created_at: datetime
    expires_at: datetime
    status: str = "pending"  # pending | once | meeting | always | deny | expired
    decided: asyncio.Event = field(default_factory=asyncio.Event)

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "meeting_id": self.meeting_id, "tool": self.tool, "question": self.question,
                "query": self.query, "asker": self.asker, "channel": self.channel,
                "created_at": self.created_at.isoformat(), "expires_at": self.expires_at.isoformat(),
                "status": self.status}


class ToolApprovals:
    """The approvals of one live meeting."""

    def __init__(self, meeting_id: str, publish: Callable[[str, Any], None], *, keep: int = 50):
        self.meeting_id = meeting_id
        self.publish = publish
        self.keep = keep
        self.items: dict[str, Approval] = {}

    def pending(self) -> list[dict[str, Any]]:
        return [a.to_dict() for a in self.items.values() if a.status == "pending"]

    def get(self, approval_id: str) -> Approval | None:
        return self.items.get(approval_id)

    def open(self, *, tool: str, question: str, query: str, asker: str, channel: str, timeout_s: float) -> Approval:
        now = utcnow()
        a = Approval(id="apr_" + uuid.uuid4().hex[:12], meeting_id=self.meeting_id, tool=tool, question=question[:2000],
                     query=query[:500], asker=asker[:120], channel=channel, created_at=now,
                     expires_at=now + timedelta(seconds=timeout_s))
        self.items[a.id] = a
        while len(self.items) > self.keep:
            oldest = next(iter(self.items))
            if self.items[oldest].status == "pending":
                break
            self.items.pop(oldest)
        data = a.to_dict()
        data.pop("status")
        data.pop("created_at")
        self.publish("tool_approval", data)
        return a

    async def wait(self, a: Approval) -> str:
        """The decision, or ``expired`` when nobody answered in time."""
        timeout = max(0.0, (a.expires_at - utcnow()).total_seconds())
        try:
            await asyncio.wait_for(a.decided.wait(), timeout=timeout)
        except asyncio.TimeoutError:
            if a.status == "pending":
                a.status = "expired"
                self.publish("tool_approval_resolved", {"id": a.id, "decision": "expired"})
        return a.status

    def decide(self, approval_id: str, decision: str) -> Approval:
        a = self.items.get(approval_id)
        if a is None:
            raise KeyError(approval_id)
        if decision not in DECISIONS:
            raise ApprovalError(f"unknown decision {decision!r}")
        if a.status != "pending":
            raise ApprovalError(f"This request was already answered ({a.status})")
        a.status = decision
        a.decided.set()
        self.publish("tool_approval_resolved", {"id": a.id, "decision": decision})
        return a

    def cancel_all(self) -> None:
        for a in self.items.values():
            if a.status == "pending":
                a.status = "expired"
                a.decided.set()
                self.publish("tool_approval_resolved", {"id": a.id, "decision": "expired"})

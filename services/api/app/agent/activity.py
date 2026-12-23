"""Agent activity log: every specialist step becomes an ``activity`` row and a live ``activity`` event."""
from __future__ import annotations

import logging
import time
from collections import deque
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, AsyncIterator

log = logging.getLogger(__name__)

AGENTS = ("coordinator", "listening", "transcription", "context", "intent", "research", "answer", "translation",
          "voice", "memory", "summary")


@dataclass
class Step:
    detail: str = ""
    status: str = "ok"  # ok | error | skipped


class ActivityLog:
    def __init__(self, db=None, bus=None, meeting_id: str | None = None, keep: int = 300):  # noqa: ANN001
        self.db = db
        self.bus = bus
        self.meeting_id = meeting_id
        self.recent: deque[dict[str, Any]] = deque(maxlen=keep)

    def record(self, agent: str, action: str, detail: str = "", duration_ms: int = 0, status: str = "ok") -> dict[str, Any]:
        detail = " ".join(str(detail).split())[:300]
        fields = {"meeting_id": self.meeting_id, "agent": agent, "action": action[:60], "detail": detail,
                  "duration_ms": int(duration_ms), "status": status if status in ("ok", "error", "skipped") else "ok"}
        item: dict[str, Any]
        if self.db is not None:
            try:
                item = self.db.add_activity(**fields).to_dict()
            except Exception as e:  # noqa: BLE001 - monitoring must never break a meeting
                log.debug("could not store activity: %s", e)
                item = {"id": None, "created_at": datetime.now(timezone.utc).isoformat(), **fields}
        else:
            item = {"id": None, "created_at": datetime.now(timezone.utc).isoformat(), **fields}
        self.recent.append(item)
        if self.bus is not None:
            self.bus.publish(self.meeting_id or "", "activity", item)
        return item

    @asynccontextmanager
    async def step(self, agent: str, action: str, detail: str = "") -> AsyncIterator[Step]:
        handle = Step(detail)
        t0 = time.perf_counter()
        try:
            yield handle
        except BaseException as e:
            handle.status = "error"
            handle.detail = f"{handle.detail} ({type(e).__name__})".strip()
            raise
        finally:
            self.record(agent, action, handle.detail, int((time.perf_counter() - t0) * 1000), handle.status)

    def of(self, agent: str) -> list[dict[str, Any]]:
        return [a for a in self.recent if a["agent"] == agent]

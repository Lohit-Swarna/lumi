"""In-process publish/subscribe used to stream live meeting events to the dashboard."""
from __future__ import annotations

import asyncio
from collections import defaultdict
from typing import Any


class EventBus:
    def __init__(self, queue_size: int = 500):
        self._subs: dict[str, set[asyncio.Queue]] = defaultdict(set)
        self.queue_size = queue_size

    def subscribe(self, channel: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(self.queue_size)
        self._subs[channel].add(q)
        return q

    def unsubscribe(self, channel: str, q: asyncio.Queue) -> None:
        self._subs[channel].discard(q)
        if not self._subs[channel]:
            self._subs.pop(channel, None)

    def publish(self, channel: str, event_type: str, data: Any) -> None:
        event = {"type": event_type, "data": data}
        for target in (channel, "*"):
            for q in list(self._subs.get(target, ())):
                if q.full():
                    try:
                        q.get_nowait()  # drop the oldest; slow consumers must not block meetings
                    except asyncio.QueueEmpty:
                        pass
                q.put_nowait({**event, "meeting_id": channel})

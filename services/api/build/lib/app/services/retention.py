"""Data retention: delete meetings older than ``privacy.retention_days`` (0 = keep forever)."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from ..agent.activity import ActivityLog
from .container import Services

log = logging.getLogger(__name__)


def purge_expired(svc: Services, live: set[str] | None = None, now: datetime | None = None) -> int:
    days = svc.runtime.current().privacy.retention_days
    if days <= 0:
        return 0
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=days)
    deleted = 0
    for mid in svc.db.meetings_older_than(cutoff):
        if live and mid in live:
            continue
        if svc.db.delete_meeting(mid):
            deleted += 1
    svc.db.delete_orphans_older_than(cutoff)
    if deleted:
        log.info("retention: deleted %d meeting(s) older than %d day(s)", deleted, days)
        ActivityLog(svc.db, svc.bus, None).record("memory", "retention", f"deleted {deleted} meeting(s) older than {days} day(s)")
    return deleted


async def retention_loop(svc: Services, live_ids, interval_s: float = 3600.0) -> None:  # noqa: ANN001
    """Runs at start-up and then every ``interval_s`` seconds."""
    while True:
        try:
            await asyncio.to_thread(purge_expired, svc, set(live_ids()))
        except Exception as e:  # noqa: BLE001
            log.warning("retention run failed: %s", e)
        await asyncio.sleep(interval_s)

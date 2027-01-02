"""Preview, then send: the only way meeting notes leave Lumi through sharing.

Every share is one the person starts for one meeting. ``preview`` draws exactly what would go where
and returns a ``preview_id`` (a hash of it); ``send`` draws it again and refuses unless the hash
matches, so what goes out is what the person saw. Nothing is shared automatically, there is no audio,
and the transcript only goes when it is ticked.

``markdown`` and ``google_docs`` are local: the dashboard copies the text (and opens a new Google Doc
for the second) and nothing is sent from here.
"""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timezone
from typing import Any

import httpx

from . import content as share_content
from . import render
from .connections import ConnectionStore
from .providers import PROVIDERS, ShareError

log = logging.getLogger(__name__)

LOCAL_TARGETS = {"markdown": "Markdown", "google_docs": "Google Docs"}
LOG_KEY = "share_log"
LOG_PER_MEETING = 20
LOG_MEETINGS = 500


def targets() -> list[str]:
    return [*LOCAL_TARGETS, *PROVIDERS]


class SharingService:
    def __init__(self, db: Any, data_dir: Any, transport: httpx.AsyncBaseTransport | None = None):
        self.db = db
        self.store = ConnectionStore(data_dir)
        self.transport = transport

    # ---------------------------------------------------------------- connections
    def connections(self) -> list[dict[str, Any]]:
        saved = self.store.all()
        return [p.public(saved.get(pid)) for pid, p in PROVIDERS.items()]

    def _provider(self, provider: str):  # noqa: ANN202
        p = PROVIDERS.get(provider)
        if p is None:
            raise ShareError("Lumi can't share there.", 404)
        return p

    def connect(self, provider: str, values: dict[str, Any]) -> dict[str, Any]:
        p = self._provider(provider)
        cfg = p.clean(values, self.store.get(provider))
        saved = self.store.put(provider, cfg)
        log.info("sharing: %s connected", provider)
        return p.public(saved)

    def disconnect(self, provider: str) -> bool:
        self._provider(provider)
        return self.store.remove(provider)

    async def test(self, provider: str) -> str:
        p = self._provider(provider)
        cfg = self.store.get(provider)
        if cfg is None:
            raise ShareError(f"{p.label} isn't set up yet.", 409)
        async with self._http() as http:
            return await p.check(http, cfg)

    def _http(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=self.transport, follow_redirects=False,
                                 headers={"User-Agent": "Lumi (meeting notes)"})

    # ---------------------------------------------------------------- preview / send
    def _content(self, meeting: Any, target: str, include: dict[str, Any] | None,
                 item_ids: list[str] | None) -> tuple[share_content.ShareContent, dict[str, bool]]:
        inc = share_content.normalize_include(meeting, include)
        if target in PROVIDERS and PROVIDERS[target].kind == "tasks":
            inc = {k: k == "action_items" for k in inc}
        arts = self.db.artifacts(meeting.id) if inc.get("docs") else []
        segs = self.db.segments(meeting.id) if inc.get("transcript") else []
        return share_content.build(meeting, inc, artifacts=arts, segments=segs, item_ids=item_ids), inc

    def preview(self, meeting: Any, target: str, include: dict[str, Any] | None = None,
                item_ids: list[str] | None = None) -> dict[str, Any]:
        if target not in targets():
            raise ShareError("Lumi can't share there.", 404)
        c, inc = self._content(meeting, target, include, item_ids)
        md = render.to_markdown(c)
        p = PROVIDERS.get(target)
        cfg = self.store.get(target) if p else None
        kind = p.kind if p else "copy"
        destination = (p.destination(cfg) if cfg else p.label) if p else LOCAL_TARGETS[target]
        tasks = [{"id": i["id"], "title": render.task_title(i), "owner": i["owner"], "due": i["due"]}
                 for i in c.action_items] if kind == "tasks" else []
        warnings: list[str] = []
        if c.guests and p:
            warnings.append("People from outside your team were in this meeting. Check that these notes are fine to share.")
        if c.transcript:
            warnings.append("The transcript has everything that was said, word for word.")
        if p and cfg is None:
            warnings.append(f"{p.label} isn't set up yet. Add it in Settings > Sharing.")
        empty = (not tasks) if kind == "tasks" else c.is_empty()
        extra = p.preview_extra(c, md) if p else {}
        out: dict[str, Any] = {
            "target": target, "label": p.label if p else LOCAL_TARGETS[target], "kind": kind,
            "destination": destination, "connected": bool(cfg) if p else True,
            "include": inc, "markdown": md, "tasks": tasks,
            "all_items": share_content.open_action_items(meeting) if kind == "tasks" else [],
            "warnings": warnings, "empty": empty,
            "preview_id": self._fingerprint(target, destination, md, tasks, extra),
            **extra,
        }
        if target == "google_docs":
            out["html"] = render.to_html(c)
        return out

    @staticmethod
    def _fingerprint(target: str, destination: str, md: str, tasks: list[dict[str, Any]],
                     extra: dict[str, Any] | None = None) -> str:
        blob = json.dumps({"t": target, "d": destination, "m": md, "k": tasks, **({"x": extra} if extra else {})},
                          sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(blob.encode()).hexdigest()[:32]

    async def send(self, meeting: Any, target: str, preview_id: str, include: dict[str, Any] | None = None,
                   item_ids: list[str] | None = None) -> dict[str, Any]:
        p = PROVIDERS.get(target)
        if p is None:
            raise ShareError("This one is copied on your computer; nothing is sent from Lumi.", 400)
        cfg = self.store.get(target)
        if cfg is None:
            raise ShareError(f"{p.label} isn't set up yet. Add it in Settings > Sharing.", 409)
        now = self.preview(meeting, target, include, item_ids)
        if not preview_id or now["preview_id"] != preview_id:
            raise ShareError("The notes changed since you looked. Look at the preview again, then send.", 409)
        if now["empty"]:
            raise ShareError("There's nothing to share yet.", 400)
        c, _ = self._content(meeting, target, include, item_ids)
        async with self._http() as http:
            result = await p.send(http, cfg, c)
        entry = {"at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "target": target,
                 "label": p.label, "destination": now["destination"], "url": result.get("url"),
                 "count": len(result.get("links") or []) or None}
        self._log(meeting.id, entry)
        log.info("sharing: meeting %s shared to %s", meeting.id, target)
        return {**result, "entry": entry}

    # ---------------------------------------------------------------- history
    def history(self, meeting_id: str) -> list[dict[str, Any]]:
        raw = self.db.get_settings().get(LOG_KEY)
        return list((raw or {}).get(meeting_id) or []) if isinstance(raw, dict) else []

    def _log(self, meeting_id: str, entry: dict[str, Any]) -> None:
        raw = self.db.get_settings().get(LOG_KEY)
        data: dict[str, list[dict[str, Any]]] = dict(raw) if isinstance(raw, dict) else {}
        data[meeting_id] = ([entry] + list(data.get(meeting_id) or []))[:LOG_PER_MEETING]
        if len(data) > LOG_MEETINGS:  # forget the meetings shared longest ago
            order = sorted(data, key=lambda k: (data[k][0].get("at") if data[k] else ""), reverse=True)
            data = {k: data[k] for k in order[:LOG_MEETINGS]}
        self.db.put_settings({LOG_KEY: data})

    def clear(self) -> None:
        """"Delete all my data": connections and the share history."""
        self.store.clear()
        self.db.put_settings({LOG_KEY: {}})

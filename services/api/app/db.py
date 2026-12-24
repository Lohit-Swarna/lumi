"""Persistence: SQLite by default, PostgreSQL (optionally with pgvector) via ``MA_DATABASE_URL``.

The schema is managed by Alembic (``app/migrations``); :class:`Database` upgrades it to the
latest revision on start-up, so there is no separate migration step to remember.
"""
from __future__ import annotations

import logging
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterator

from sqlalchemy import (JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, create_engine, delete, func,
                        inspect, select, text)
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker

log = logging.getLogger(__name__)

RESPONSE_POLICIES = ("auto", "suggest", "silent")
INTERACTION_STATUSES = ("answered", "suggested", "approved", "dismissed")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return uuid.uuid4().hex[:16]


class Base(DeclarativeBase):
    pass


class Meeting(Base):
    __tablename__ = "meetings"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    title: Mapped[str] = mapped_column(String(200), default="")
    url: Mapped[str] = mapped_column(Text)
    platform: Mapped[str] = mapped_column(String(20))
    mode: Mapped[str] = mapped_column(String(12), default="bot", server_default="bot")
    bot_name: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(30), default="pending")
    status_detail: Mapped[str] = mapped_column(Text, default="")
    language: Mapped[str] = mapped_column(String(10), default="")
    translate_to: Mapped[str] = mapped_column(String(10), default="")
    response_policy: Mapped[str] = mapped_column(String(10), default="auto", server_default="auto")
    voice_replies: Mapped[bool] = mapped_column(Boolean, default=True)
    chat_replies: Mapped[bool] = mapped_column(Boolean, default=True)
    post_translations: Mapped[bool] = mapped_column(Boolean, default=False)
    participants: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    summary: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    running_summary: Mapped[str] = mapped_column(Text, default="")  # the live notes (API: "notes")
    notes_locked: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    action_items: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    guests: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    guest_mode: Mapped[str] = mapped_column(String(12), default="notes_only", server_default="notes_only")
    tool_grants: Mapped[dict[str, str] | None] = mapped_column(JSON, nullable=True)

    segments: Mapped[list["Segment"]] = relationship(back_populates="meeting", cascade="all, delete-orphan", order_by="Segment.id")
    interactions: Mapped[list["Interaction"]] = relationship(back_populates="meeting", cascade="all, delete-orphan", order_by="Interaction.id")
    artifacts: Mapped[list["Artifact"]] = relationship(back_populates="meeting", cascade="all, delete-orphan")

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "url": self.url,
            "platform": self.platform,
            "mode": self.mode or "bot",
            "bot_name": self.bot_name,
            "status": self.status,
            "status_detail": self.status_detail,
            "language": self.language,
            "translate_to": self.translate_to,
            "response_policy": self.response_policy or "auto",
            "voice_replies": self.voice_replies,
            "chat_replies": self.chat_replies,
            "post_translations": self.post_translations,
            "participants": list(self.participants or []),
            "created_at": _iso(self.created_at),
            "started_at": _iso(self.started_at),
            "ended_at": _iso(self.ended_at),
            "summary": self.summary,
            "notes": self.running_summary or "",
            "notes_locked": bool(self.notes_locked),
            "action_items": [dict(a) for a in (self.action_items or [])],
            "guests": list(self.guests or []),
            "guest_mode": self.guest_mode or "notes_only",
            "tool_grants": dict(self.tool_grants or {}),
        }


class Segment(Base):
    __tablename__ = "segments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    meeting_id: Mapped[str] = mapped_column(ForeignKey("meetings.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    offset_s: Mapped[float] = mapped_column(Float, default=0.0)
    duration_s: Mapped[float] = mapped_column(Float, default=0.0)
    speaker: Mapped[str] = mapped_column(String(120), default="Participant")
    source: Mapped[str] = mapped_column(String(20), default="audio")  # audio | chat | assistant
    text: Mapped[str] = mapped_column(Text)
    language: Mapped[str] = mapped_column(String(10), default="")
    translation: Mapped[str] = mapped_column(Text, default="")

    meeting: Mapped[Meeting] = relationship(back_populates="segments")

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "meeting_id": self.meeting_id,
            "created_at": _iso(self.created_at),
            "offset_s": round(self.offset_s, 2),
            "duration_s": round(self.duration_s, 2),
            "speaker": self.speaker,
            "source": self.source,
            "text": self.text,
            "language": self.language,
            "translation": self.translation,
        }


class Interaction(Base):
    __tablename__ = "interactions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    meeting_id: Mapped[str] = mapped_column(ForeignKey("meetings.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    channel: Mapped[str] = mapped_column(String(20), default="voice")  # voice | chat | dashboard | extension
    asked_by: Mapped[str] = mapped_column(String(120), default="")
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(12), default="answered", server_default="answered")
    sources: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    used_search: Mapped[bool] = mapped_column(Boolean, default=False)
    grounded: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)

    meeting: Mapped[Meeting] = relationship(back_populates="interactions")

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "meeting_id": self.meeting_id,
            "created_at": _iso(self.created_at),
            "channel": self.channel,
            "asked_by": self.asked_by,
            "question": self.question,
            "answer": self.answer,
            "status": self.status or "answered",
            "sources": [_source(s) for s in (self.sources or [])],
            "used_search": self.used_search,
            "grounded": bool(self.grounded),
            "latency_ms": self.latency_ms,
        }


ARTIFACT_KINDS = ("doc", "whiteboard")
ARTIFACT_STATUSES = ("drafting", "ready", "failed")


def new_artifact_id() -> str:
    return "art_" + uuid.uuid4().hex[:16]


class Artifact(Base):
    """A doc or whiteboard Lumi builds during a meeting (interfaces.md v3, "Artifacts")."""

    __tablename__ = "artifacts"

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=new_artifact_id)
    meeting_id: Mapped[str] = mapped_column(ForeignKey("meetings.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(12), default="doc")
    title: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(12), default="drafting")
    request: Mapped[str] = mapped_column(Text, default="")
    requested_by: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    version: Mapped[int] = mapped_column(Integer, default=1)
    error: Mapped[str] = mapped_column(Text, default="")
    content: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    meeting: Mapped[Meeting] = relationship(back_populates="artifacts")

    def to_dict(self) -> dict[str, Any]:
        content = dict(self.content or {})
        if self.kind == "whiteboard":
            content.setdefault("notes", [])
            content.setdefault("groups", [])
        else:
            content.setdefault("markdown", "")
        return {"id": self.id, "meeting_id": self.meeting_id, "kind": self.kind, "title": self.title,
                "status": self.status, "request": self.request, "requested_by": self.requested_by,
                "created_at": _iso(self.created_at), "updated_at": _iso(self.updated_at), "version": self.version,
                "error": self.error or "", "content": content}


class SearchRecord(Base):
    __tablename__ = "searches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    meeting_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    query: Mapped[str] = mapped_column(Text)
    cached: Mapped[bool] = mapped_column(Boolean, default=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    results: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "meeting_id": self.meeting_id, "created_at": _iso(self.created_at), "query": self.query,
                "cached": bool(self.cached), "latency_ms": self.latency_ms,
                "results": [_source(s) for s in (self.results or [])]}


class Activity(Base):
    __tablename__ = "activity"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    meeting_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    agent: Mapped[str] = mapped_column(String(20))
    action: Mapped[str] = mapped_column(String(60))
    detail: Mapped[str] = mapped_column(Text, default="")
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(10), default="ok")

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "meeting_id": self.meeting_id, "created_at": _iso(self.created_at), "agent": self.agent,
                "action": self.action, "detail": self.detail, "duration_ms": self.duration_ms, "status": self.status}


class SettingRow(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class MemoryChunk(Base):
    """A passage of a meeting transcript and its embedding (semantic memory).

    ``embedding`` (JSON list of floats) is always stored; on PostgreSQL with pgvector an extra
    ``embedding_vec vector`` column is added at runtime and used for ranking in SQL.
    """

    __tablename__ = "memory_chunks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    meeting_id: Mapped[str] = mapped_column(String(32), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    offset_s: Mapped[float] = mapped_column(Float, default=0.0)
    text: Mapped[str] = mapped_column(Text)
    model: Mapped[str] = mapped_column(String(120), default="")
    dim: Mapped[int] = mapped_column(Integer, default=0)
    embedding: Mapped[list[float] | None] = mapped_column(JSON, nullable=True)


class DetectionRow(Base):
    """A meeting the desktop companion, the extension or the calendar watcher noticed."""

    __tablename__ = "detections"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    data: Mapped[dict[str, Any]] = mapped_column(JSON)


def _source(s: dict[str, Any]) -> dict[str, Any]:
    out = dict(s)
    out.setdefault("score", 0.0)
    out.setdefault("engine", "")
    return out


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


MIGRATIONS_DIR = Path(__file__).parent / "migrations"


def upgrade_schema(engine: Engine) -> None:
    """Bring the schema to the latest Alembic revision.

    Databases created by the pre-Alembic version (tables but no ``alembic_version``) are stamped
    with the first revision, which matches that schema, and then upgraded.
    """
    alembic_log = logging.getLogger("alembic")
    if alembic_log.level == logging.NOTSET:
        alembic_log.setLevel(logging.WARNING)  # its INFO lines are noise at every start-up
    from alembic import command
    from alembic.config import Config

    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        tables = set(inspect(conn).get_table_names())
        if "meetings" in tables and "alembic_version" not in tables:
            command.stamp(cfg, "0001")
        command.upgrade(cfg, "head")


class Database:
    def __init__(self, url: str):
        kwargs: dict[str, Any] = {"future": True}
        if url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
        else:
            kwargs["pool_pre_ping"] = True
        self.url = url
        self.engine = create_engine(url, **kwargs)
        self._factory = sessionmaker(self.engine, expire_on_commit=False)
        upgrade_schema(self.engine)
        self.pgvector = False  # set by enable_pgvector()

    @property
    def dialect(self) -> str:
        return self.engine.dialect.name

    @contextmanager
    def session(self) -> Iterator[Session]:
        s = self._factory()
        try:
            yield s
            s.commit()
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()

    def ping(self) -> dict[str, Any]:
        try:
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return {"ok": True, "dialect": self.dialect, "pgvector": self.pgvector}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "dialect": self.dialect, "error": type(e).__name__}

    def enable_pgvector(self) -> bool:
        """On PostgreSQL, try to enable pgvector and add the vector column. Idempotent."""
        if self.dialect != "postgresql":
            return False
        try:
            with self.engine.begin() as conn:
                conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
                conn.execute(text("ALTER TABLE memory_chunks ADD COLUMN IF NOT EXISTS embedding_vec vector"))
            self.pgvector = True
        except Exception as e:  # noqa: BLE001
            log.info("pgvector is not available, semantic memory ranks vectors in Python: %s", type(e).__name__)
            self.pgvector = False
        return self.pgvector

    # ---- meetings -------------------------------------------------------
    def create_meeting(self, **fields: Any) -> Meeting:
        with self.session() as s:
            m = Meeting(**fields)
            s.add(m)
            s.flush()
            s.refresh(m)
            return m

    def get_meeting(self, meeting_id: str) -> Meeting | None:
        with self.session() as s:
            return s.get(Meeting, meeting_id)

    def list_meetings(self, limit: int = 100) -> list[Meeting]:
        with self.session() as s:
            return list(s.scalars(select(Meeting).order_by(Meeting.created_at.desc()).limit(limit)))

    def meetings_by_ids(self, ids: list[str] | None = None, since: datetime | None = None,
                        limit: int = 1000) -> list[Meeting]:
        with self.session() as s:
            q = select(Meeting).order_by(Meeting.created_at.desc()).limit(limit)
            if ids is not None:
                q = q.where(Meeting.id.in_(ids))
            if since is not None:
                q = q.where(Meeting.created_at >= since)
            return list(s.scalars(q))

    def mutate_meeting(self, meeting_id: str, fn: Callable[[Meeting], Any]) -> tuple[Meeting | None, Any]:
        """Read-modify-write one meeting in a single transaction; returns (meeting, fn's result)."""
        with self.session() as s:
            m = s.get(Meeting, meeting_id)
            if m is None:
                return None, None
            out = fn(m)
            s.flush()
            s.refresh(m)
            return m, out

    def update_meeting(self, meeting_id: str, **fields: Any) -> Meeting | None:
        with self.session() as s:
            m = s.get(Meeting, meeting_id)
            if m is None:
                return None
            for k, v in fields.items():
                setattr(m, k, v)
            s.flush()
            s.refresh(m)
            return m

    def delete_meeting(self, meeting_id: str) -> bool:
        with self.session() as s:
            m = s.get(Meeting, meeting_id)
            if m is None:
                return False
            s.delete(m)
            for model in (MemoryChunk, SearchRecord, Activity):
                s.execute(delete(model).where(model.meeting_id == meeting_id))
            return True

    def meetings_older_than(self, cutoff: datetime) -> list[str]:
        with self.session() as s:
            return list(s.scalars(select(Meeting.id).where(Meeting.created_at < cutoff)))

    def delete_orphans_older_than(self, cutoff: datetime) -> None:
        """Searches and activity not tied to a meeting (playground use) follow the same retention."""
        with self.session() as s:
            for model in (SearchRecord, Activity):
                s.execute(delete(model).where(model.meeting_id.is_(None), model.created_at < cutoff))

    def delete_everything(self) -> int:
        with self.session() as s:
            n = s.scalar(select(func.count()).select_from(Meeting)) or 0
            for model in (Artifact, Interaction, Segment, MemoryChunk, SearchRecord, Activity, DetectionRow, Meeting):
                s.execute(delete(model))
            return int(n)

    # ---- transcript -------------------------------------------------------
    def add_segment(self, meeting_id: str, **fields: Any) -> Segment:
        with self.session() as s:
            seg = Segment(meeting_id=meeting_id, **fields)
            s.add(seg)
            s.flush()
            s.refresh(seg)
            return seg

    def update_segment(self, segment_id: int, **fields: Any) -> Segment | None:
        with self.session() as s:
            seg = s.get(Segment, segment_id)
            if seg is None:
                return None
            for k, v in fields.items():
                setattr(seg, k, v)
            s.flush()
            s.refresh(seg)
            return seg

    def segments(self, meeting_id: str, after_id: int = 0) -> list[Segment]:
        with self.session() as s:
            q = select(Segment).where(Segment.meeting_id == meeting_id, Segment.id > after_id).order_by(Segment.id)
            return list(s.scalars(q))

    # ---- Q&A ----------------------------------------------------------------
    def add_interaction(self, meeting_id: str, **fields: Any) -> Interaction:
        with self.session() as s:
            it = Interaction(meeting_id=meeting_id, **fields)
            s.add(it)
            s.flush()
            s.refresh(it)
            return it

    def get_interaction(self, interaction_id: int) -> Interaction | None:
        with self.session() as s:
            return s.get(Interaction, interaction_id)

    def update_interaction(self, interaction_id: int, **fields: Any) -> Interaction | None:
        with self.session() as s:
            it = s.get(Interaction, interaction_id)
            if it is None:
                return None
            for k, v in fields.items():
                setattr(it, k, v)
            s.flush()
            s.refresh(it)
            return it

    def interactions(self, meeting_id: str) -> list[Interaction]:
        with self.session() as s:
            q = select(Interaction).where(Interaction.meeting_id == meeting_id).order_by(Interaction.id)
            return list(s.scalars(q))

    def all_interactions(self, meeting_id: str | None = None, limit: int = 5000) -> list[Interaction]:
        with self.session() as s:
            q = select(Interaction).order_by(Interaction.id.desc()).limit(limit)
            if meeting_id:
                q = q.where(Interaction.meeting_id == meeting_id)
            return list(s.scalars(q))

    # ---- artifacts ---------------------------------------------------------------
    def add_artifact(self, meeting_id: str, **fields: Any) -> Artifact:
        with self.session() as s:
            a = Artifact(meeting_id=meeting_id, **fields)
            s.add(a)
            s.flush()
            s.refresh(a)
            return a

    def get_artifact(self, artifact_id: str) -> Artifact | None:
        with self.session() as s:
            return s.get(Artifact, artifact_id)

    def artifacts(self, meeting_id: str) -> list[Artifact]:
        with self.session() as s:
            q = select(Artifact).where(Artifact.meeting_id == meeting_id).order_by(Artifact.created_at.desc(),
                                                                                    Artifact.id.desc())
            return list(s.scalars(q))

    def update_artifact(self, artifact_id: str, expect_version: int | None = None,
                        **fields: Any) -> tuple[Artifact | None, bool]:
        """Update an artifact and bump its version. With ``expect_version`` the update only happens when
        the stored version still matches (optimistic locking); returns (artifact, updated)."""
        with self.session() as s:
            a = s.get(Artifact, artifact_id)
            if a is None:
                return None, False
            if expect_version is not None and a.version != expect_version:
                return a, False
            for k, v in fields.items():
                setattr(a, k, v)
            a.version = (a.version or 0) + 1
            a.updated_at = utcnow()
            s.flush()
            s.refresh(a)
            return a, True

    def delete_artifact(self, artifact_id: str) -> bool:
        with self.session() as s:
            a = s.get(Artifact, artifact_id)
            if a is None:
                return False
            s.delete(a)
            return True

    # ---- search history ------------------------------------------------------
    def add_search(self, **fields: Any) -> SearchRecord:
        with self.session() as s:
            rec = SearchRecord(**fields)
            s.add(rec)
            s.flush()
            s.refresh(rec)
            return rec

    def searches(self, meeting_id: str | None = None, limit: int = 50) -> list[SearchRecord]:
        with self.session() as s:
            q = select(SearchRecord).order_by(SearchRecord.id.desc()).limit(limit)
            if meeting_id:
                q = q.where(SearchRecord.meeting_id == meeting_id)
            return list(s.scalars(q))

    # ---- agent activity -------------------------------------------------------
    def add_activity(self, **fields: Any) -> Activity:
        with self.session() as s:
            a = Activity(**fields)
            s.add(a)
            s.flush()
            s.refresh(a)
            return a

    def activity(self, meeting_id: str | None = None, limit: int = 100) -> list[Activity]:
        with self.session() as s:
            q = select(Activity).order_by(Activity.id.desc()).limit(limit)
            if meeting_id:
                q = q.where(Activity.meeting_id == meeting_id)
            return list(s.scalars(q))

    # ---- runtime settings -----------------------------------------------------
    def get_settings(self) -> dict[str, Any]:
        with self.session() as s:
            return {row.key: row.value for row in s.scalars(select(SettingRow))}

    def put_settings(self, values: dict[str, Any]) -> None:
        with self.session() as s:
            for key, value in values.items():
                row = s.get(SettingRow, key)
                if row is None:
                    s.add(SettingRow(key=key, value=value))
                else:
                    row.value = value
                    row.updated_at = utcnow()

    # ---- companion detections ---------------------------------------------------
    def save_detection(self, detection: dict[str, Any]) -> None:
        with self.session() as s:
            row = s.get(DetectionRow, detection["id"])
            if row is None:
                created = datetime.fromisoformat(detection["created_at"]) if detection.get("created_at") else utcnow()
                s.add(DetectionRow(id=detection["id"], created_at=created, data=dict(detection)))
            else:
                row.data = dict(detection)

    def recent_detections(self, since: datetime, limit: int = 500) -> list[dict[str, Any]]:
        with self.session() as s:
            q = select(DetectionRow).where(DetectionRow.created_at >= since).order_by(DetectionRow.created_at).limit(limit)
            return [dict(r.data) for r in s.scalars(q)]

    def delete_detections_older_than(self, cutoff: datetime) -> None:
        with self.session() as s:
            s.execute(delete(DetectionRow).where(DetectionRow.created_at < cutoff))

    # ---- semantic memory -------------------------------------------------------
    def clear_memory(self, meeting_id: str) -> None:
        with self.session() as s:
            s.execute(delete(MemoryChunk).where(MemoryChunk.meeting_id == meeting_id))
            m = s.get(Meeting, meeting_id)
            if m is not None:
                m.running_summary = ""
                m.notes_locked = False

    def memory_chunks(self, meeting_id: str) -> list[MemoryChunk]:
        with self.session() as s:
            q = select(MemoryChunk).where(MemoryChunk.meeting_id == meeting_id).order_by(MemoryChunk.id)
            return list(s.scalars(q))

    def memory_chunks_for(self, meeting_ids: list[str] | None, model: str, dim: int,
                          limit: int = 50_000) -> list[MemoryChunk]:
        """Passages of many meetings (all when ``meeting_ids`` is None) embedded with ``model``."""
        with self.session() as s:
            q = select(MemoryChunk).where(MemoryChunk.model == model, MemoryChunk.dim == dim).order_by(
                MemoryChunk.id.desc()).limit(limit)
            if meeting_ids is not None:
                q = q.where(MemoryChunk.meeting_id.in_(meeting_ids))
            return list(s.scalars(q))

    # ---- stats ------------------------------------------------------------------
    def stats(self) -> dict[str, Any]:
        with self.session() as s:
            meetings_total = s.scalar(select(func.count()).select_from(Meeting)) or 0
            seconds = s.scalar(select(func.coalesce(func.sum(Segment.duration_s), 0.0)).where(Segment.source == "audio")) or 0.0
            answered = s.scalar(select(func.count()).select_from(Interaction)
                                .where(Interaction.status.in_(("answered", "approved")))) or 0
            searches = s.scalar(select(func.count()).select_from(SearchRecord)) or 0
            avg_latency = s.scalar(select(func.avg(Interaction.latency_ms))) or 0
            today = utcnow().date()
            start = datetime(today.year, today.month, today.day, tzinfo=timezone.utc) - timedelta(days=6)
            m_dates = [as_utc(d) for d in s.scalars(select(Meeting.created_at).where(Meeting.created_at >= start))]
            q_dates = [as_utc(d) for d in s.scalars(select(Interaction.created_at).where(Interaction.created_at >= start))]
        days = []
        for i in range(7):
            d = (start + timedelta(days=i)).date()
            days.append({"date": d.isoformat(), "meetings": sum(1 for x in m_dates if x and x.date() == d),
                         "questions": sum(1 for x in q_dates if x and x.date() == d)})
        return {"meetings_total": int(meetings_total), "minutes_transcribed": round(float(seconds) / 60.0, 2),
                "questions_answered": int(answered), "searches": int(searches),
                "avg_answer_latency_ms": int(round(float(avg_latency))), "last_7_days": days}

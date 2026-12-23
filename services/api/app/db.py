"""Persistence (SQLite by default, any SQLAlchemy URL works)."""
from __future__ import annotations

import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker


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
    bot_name: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(30), default="pending")
    status_detail: Mapped[str] = mapped_column(Text, default="")
    language: Mapped[str] = mapped_column(String(10), default="")
    translate_to: Mapped[str] = mapped_column(String(10), default="")
    voice_replies: Mapped[bool] = mapped_column(Boolean, default=True)
    chat_replies: Mapped[bool] = mapped_column(Boolean, default=True)
    post_translations: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    summary: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    running_summary: Mapped[str] = mapped_column(Text, default="")

    segments: Mapped[list["Segment"]] = relationship(back_populates="meeting", cascade="all, delete-orphan", order_by="Segment.id")
    interactions: Mapped[list["Interaction"]] = relationship(back_populates="meeting", cascade="all, delete-orphan", order_by="Interaction.id")

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "url": self.url,
            "platform": self.platform,
            "bot_name": self.bot_name,
            "status": self.status,
            "status_detail": self.status_detail,
            "language": self.language,
            "translate_to": self.translate_to,
            "voice_replies": self.voice_replies,
            "chat_replies": self.chat_replies,
            "post_translations": self.post_translations,
            "created_at": _iso(self.created_at),
            "started_at": _iso(self.started_at),
            "ended_at": _iso(self.ended_at),
            "summary": self.summary,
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
    channel: Mapped[str] = mapped_column(String(20), default="voice")  # voice | chat | dashboard
    asked_by: Mapped[str] = mapped_column(String(120), default="")
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[str] = mapped_column(Text, default="")
    sources: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    used_search: Mapped[bool] = mapped_column(Boolean, default=False)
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
            "sources": self.sources or [],
            "used_search": self.used_search,
            "latency_ms": self.latency_ms,
        }


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


class Database:
    def __init__(self, url: str):
        kwargs: dict[str, Any] = {}
        if url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
        self.engine = create_engine(url, future=True, **kwargs)
        self._factory = sessionmaker(self.engine, expire_on_commit=False)
        Base.metadata.create_all(self.engine)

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
            return True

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

    def interactions(self, meeting_id: str) -> list[Interaction]:
        with self.session() as s:
            q = select(Interaction).where(Interaction.meeting_id == meeting_id).order_by(Interaction.id)
            return list(s.scalars(q))

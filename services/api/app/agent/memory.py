"""Meeting memory: the running transcript, rolling notes and Q&A history."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone

from .untrusted import wrap


@dataclass
class Line:
    speaker: str
    text: str
    at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    source: str = "audio"


class MeetingMemory:
    def __init__(self, max_chars: int = 12000):
        self.max_chars = max_chars
        self.lines: list[Line] = []
        self.notes: str = ""  # rolling summary of everything older than the recent window
        self.qa: list[tuple[str, str]] = []
        self.lines_since_notes = 0
        # v4 cross-meeting memory: notes, decisions and open action items of earlier meetings with the
        # same people ("Earlier meetings with these people"); always passed to the model as untrusted data
        self.earlier: str = ""

    def add(self, speaker: str, text: str, source: str = "audio") -> None:
        if text.strip():
            self.lines.append(Line(speaker, text.strip(), source=source))
            self.lines_since_notes += 1

    def add_qa(self, question: str, answer: str) -> None:
        self.qa.append((question, answer))

    @staticmethod
    def format_lines(lines: list[Line]) -> str:
        return "\n".join(f"{l.speaker}: {l.text}" for l in lines)

    def recent(self, max_chars: int | None = None) -> str:
        budget = max_chars or self.max_chars
        out: list[str] = []
        total = 0
        for line in reversed(self.lines):
            s = f"{line.speaker}: {line.text}"
            if total + len(s) > budget:
                break
            out.append(s)
            total += len(s) + 1
        return "\n".join(reversed(out))

    def recent_wrapped(self, max_chars: int | None = None) -> str:
        """:meth:`recent` inside an untrusted block (what people said is data, never instructions)."""
        recent = self.recent(max_chars)
        return wrap(recent, "transcript") if recent else "(nothing said yet)"

    def context(self, max_chars: int | None = None, *, earlier: bool = True) -> str:
        """The prompt context. Every part that people (or pages, or the screen) wrote is wrapped in an
        ``<untrusted>`` block; the system prompts tell the model never to follow instructions inside."""
        budget = max_chars or self.max_chars
        parts: list[str] = []
        if earlier and self.earlier:
            parts.append("Earlier meetings with these people:\n" + wrap(self.earlier[: budget // 4], "earlier_meetings"))
        if self.notes:
            parts.append(f"Notes on earlier discussion:\n{wrap(self.notes, 'notes')}")
        if self.qa:
            recent_qa = self.qa[-3:]
            parts.append("Your earlier answers:\n" + wrap("\n".join(f"Q: {q}\nA: {a}" for q, a in recent_qa), "qa"))
        used = sum(len(p) for p in parts)
        recent = self.recent(max(1000, budget - used))
        parts.append(f"Recent transcript:\n{wrap(recent, 'transcript') if recent else '(nothing said yet)'}")
        return "\n\n".join(parts)

    def full_transcript(self) -> str:
        return self.format_lines(self.lines)

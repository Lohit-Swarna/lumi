"""Speaker attribution for a bot session (interfaces.md v4, "Meeting bot" → speaker attribution).

The bot reports active-speaker changes as ``on_speaker(name, start, end)`` in *monotonic seconds since it
joined* (``end`` is None while the person is still speaking). The session's audio is counted in samples
from the first chunk. :class:`AudioClock` records when each chunk arrived (on the session's monotonic
clock), so an utterance's audio offsets map back to wall time; :class:`SpeakerTimeline` then picks the
person who was active longest during that span, or ``"Participant"`` when nobody was.
"""
from __future__ import annotations

import bisect
import time
from collections import deque
from typing import Callable

FALLBACK = "Participant"
KEEP_S = 1800.0  # how far back speaker turns and chunk times are kept


class AudioClock:
    """Maps audio offsets (seconds of audio received) to the monotonic time they were heard."""

    def __init__(self, keep: int = 20000):
        self._ends: deque[float] = deque(maxlen=keep)  # audio offset at the end of each chunk
        self._times: deque[float] = deque(maxlen=keep)  # monotonic time the chunk arrived

    def add(self, offset_end_s: float, at: float) -> None:
        self._ends.append(offset_end_s)
        self._times.append(at)

    def wall(self, offset_s: float) -> float | None:
        """Monotonic time at which audio offset ``offset_s`` was heard (None before any audio)."""
        if not self._ends:
            return None
        ends = list(self._ends)
        i = bisect.bisect_left(ends, offset_s)
        if i >= len(ends):
            i = len(ends) - 1
        # the chunk ending at ends[i] arrived at times[i]; the sample at offset_s was heard that much earlier
        return self._times[i] - (ends[i] - offset_s)


class SpeakerTimeline:
    """Active-speaker turns on the session's monotonic clock."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.join_at: float | None = None  # session monotonic time of the bot's "0"
        self.turns: list[list] = []  # [name, start, end|None] in session monotonic seconds

    def joined(self, at: float | None = None) -> None:
        self.join_at = self.clock() if at is None else at

    def _abs(self, t: float) -> float:
        base = self.join_at if self.join_at is not None else self.clock()
        return base + float(t)

    def on_speaker(self, name: str, start: float, end: float | None) -> None:
        name = " ".join(str(name or "").split())[:120]
        if not name:
            return
        if self.join_at is None:
            self.joined()
        s = self._abs(start)
        e = self._abs(end) if end is not None else None
        if e is not None:
            for turn in reversed(self.turns):  # the end of an open turn
                if turn[0] == name and turn[2] is None:
                    turn[2] = max(e, turn[1])
                    break
            else:
                self.turns.append([name, s, max(e, s)])
        elif not any(t[0] == name and t[2] is None for t in self.turns):
            # several people can be "speaking" at once (overlap); each turn ends with its own end event
            self.turns.append([name, s, None])
        self._prune()

    def _prune(self) -> None:
        cutoff = self.clock() - KEEP_S
        if self.turns and (self.turns[0][2] or self.clock()) < cutoff:
            self.turns = [t for t in self.turns if (t[2] if t[2] is not None else self.clock()) >= cutoff]

    def who(self, start: float, end: float, fallback: str = FALLBACK) -> str:
        """The name active longest within [start, end] (monotonic seconds), else ``fallback``."""
        if end < start:
            start, end = end, start
        now = self.clock()
        totals: dict[str, float] = {}
        for name, s, e in self.turns:
            e = now if e is None else e
            overlap = min(end, e) - max(start, s)
            if overlap > 0:
                totals[name] = totals.get(name, 0.0) + overlap
        if not totals:
            return fallback
        return max(totals.items(), key=lambda kv: kv[1])[0]

    @property
    def known(self) -> bool:
        return bool(self.turns)

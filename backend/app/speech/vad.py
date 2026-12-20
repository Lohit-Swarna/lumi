"""Energy-based voice activity detection that cuts a live stream into utterances.

Dependency-free and fast enough for many concurrent meetings. faster-whisper's own
Silero VAD is still applied inside each utterance (see stt.py) to trim silence.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .audio import SAMPLE_RATE, rms_db

FRAME_MS = 20
FRAME = SAMPLE_RATE * FRAME_MS // 1000


@dataclass
class Utterance:
    audio: np.ndarray
    start_s: float  # offset from the start of the stream

    @property
    def duration_s(self) -> float:
        return self.audio.size / SAMPLE_RATE


class Segmenter:
    def __init__(self, threshold_db: float = -42.0, min_speech_ms: int = 300, silence_ms: int = 700,
                 max_segment_s: float = 20.0, preroll_ms: int = 300):
        self.threshold_db = threshold_db
        self.min_speech_frames = max(1, min_speech_ms // FRAME_MS)
        self.silence_frames = max(1, silence_ms // FRAME_MS)
        self.max_frames = int(max_segment_s * 1000 / FRAME_MS)
        self.preroll_frames = preroll_ms // FRAME_MS
        self.noise_floor = -70.0
        self._pending = np.zeros(0, dtype=np.float32)
        self._frames_seen = 0
        self._history: list[np.ndarray] = []
        self._speech: list[np.ndarray] = []
        self._speech_start = 0
        self._voiced_run = 0
        self._silence_run = 0
        self._in_speech = False

    def _threshold(self) -> float:
        return max(self.threshold_db, self.noise_floor + 12.0)

    def feed(self, audio: np.ndarray) -> list[Utterance]:
        out: list[Utterance] = []
        data = np.concatenate([self._pending, audio.astype(np.float32)])
        n = data.size // FRAME
        self._pending = data[n * FRAME:]
        for i in range(n):
            frame = data[i * FRAME:(i + 1) * FRAME]
            u = self._process(frame)
            if u is not None:
                out.append(u)
        return out

    def _process(self, frame: np.ndarray) -> Utterance | None:
        level = rms_db(frame)
        voiced = level > self._threshold()
        idx = self._frames_seen
        self._frames_seen += 1
        if not voiced:
            # slowly track background noise
            self.noise_floor = 0.95 * self.noise_floor + 0.05 * level if level > -100 else self.noise_floor
        if not self._in_speech:
            self._history.append(frame)
            if len(self._history) > self.preroll_frames + self.min_speech_frames:
                self._history.pop(0)
            self._voiced_run = self._voiced_run + 1 if voiced else 0
            if self._voiced_run >= self.min_speech_frames:
                self._in_speech = True
                self._speech = list(self._history)
                self._speech_start = idx - len(self._history) + 1
                self._history = []
                self._silence_run = 0
            return None
        self._speech.append(frame)
        self._silence_run = 0 if voiced else self._silence_run + 1
        if self._silence_run >= self.silence_frames or len(self._speech) >= self.max_frames:
            return self._emit()
        return None

    def _emit(self) -> Utterance:
        frames = self._speech
        if self._silence_run:  # trim trailing silence but keep a little tail
            keep = len(frames) - max(0, self._silence_run - 5)
            frames = frames[:keep]
        audio = np.concatenate(frames) if frames else np.zeros(0, dtype=np.float32)
        u = Utterance(audio=audio, start_s=self._speech_start * FRAME_MS / 1000.0)
        self._speech = []
        self._in_speech = False
        self._voiced_run = 0
        self._silence_run = 0
        return u

    def flush(self) -> Utterance | None:
        if self._in_speech and len(self._speech) >= self.min_speech_frames:
            return self._emit()
        return None

"""Voice activity detection that cuts a live stream into utterances.

Two engines share the same utterance rules (minimum speech, pre-roll, end of utterance after a
silence, maximum length):

* ``SileroSegmenter`` runs the Silero VAD neural network (MIT) on 512-sample windows (32 ms at
  16 kHz), using the ONNX model bundled inside faster-whisper. Robust against noise and music.
* ``Segmenter`` (energy) is dependency-free with an adaptive noise floor; the fallback when
  onnxruntime/faster-whisper are not installed.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from .audio import SAMPLE_RATE, rms_db

log = logging.getLogger(__name__)

FRAME_MS = 20
FRAME = SAMPLE_RATE * FRAME_MS // 1000
SILERO_WINDOW = 512  # samples at 16 kHz
SILERO_CONTEXT = 64


@dataclass
class Utterance:
    audio: np.ndarray
    start_s: float  # offset from the start of the stream

    @property
    def duration_s(self) -> float:
        return self.audio.size / SAMPLE_RATE


class FrameSegmenter:
    """Frame-by-frame utterance state machine; subclasses decide whether a frame is voiced."""

    engine = "base"

    def __init__(self, frame_samples: int, min_speech_ms: int = 300, silence_ms: int = 700, max_segment_s: float = 20.0,
                 preroll_ms: int = 300):
        self.frame = frame_samples
        frame_ms = frame_samples * 1000 / SAMPLE_RATE
        self.frame_ms = frame_ms
        self.min_speech_frames = max(1, int(round(min_speech_ms / frame_ms)))
        self.silence_frames = max(1, int(round(silence_ms / frame_ms)))
        self.max_frames = int(max_segment_s * 1000 / frame_ms)
        self.preroll_frames = int(preroll_ms / frame_ms)
        self.tail_frames = max(1, int(round(100 / frame_ms)))  # keep ~100 ms after the last voiced frame
        self._pending = np.zeros(0, dtype=np.float32)
        self._frames_seen = 0
        self._history: list[np.ndarray] = []
        self._speech: list[np.ndarray] = []
        self._speech_start = 0
        self._voiced_run = 0
        self._silence_run = 0
        self._in_speech = False

    def _voiced(self, frame: np.ndarray) -> bool:  # pragma: no cover - abstract
        raise NotImplementedError

    def feed(self, audio: np.ndarray) -> list[Utterance]:
        out: list[Utterance] = []
        data = np.concatenate([self._pending, audio.astype(np.float32)])
        n = data.size // self.frame
        self._pending = data[n * self.frame:]
        for i in range(n):
            u = self._process(data[i * self.frame:(i + 1) * self.frame])
            if u is not None:
                out.append(u)
        return out

    def _process(self, frame: np.ndarray) -> Utterance | None:
        voiced = self._voiced(frame)
        idx = self._frames_seen
        self._frames_seen += 1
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
            keep = len(frames) - max(0, self._silence_run - self.tail_frames)
            frames = frames[:keep]
        audio = np.concatenate(frames) if frames else np.zeros(0, dtype=np.float32)
        u = Utterance(audio=audio, start_s=self._speech_start * self.frame / SAMPLE_RATE)
        self._speech = []
        self._in_speech = False
        self._voiced_run = 0
        self._silence_run = 0
        self._after_emit()
        return u

    def _after_emit(self) -> None:
        return None

    def flush(self) -> Utterance | None:
        if self._in_speech and len(self._speech) >= self.min_speech_frames:
            return self._emit()
        return None


class Segmenter(FrameSegmenter):
    """Energy VAD with an adaptive noise floor (20 ms frames)."""

    engine = "energy"

    def __init__(self, threshold_db: float = -42.0, min_speech_ms: int = 300, silence_ms: int = 700,
                 max_segment_s: float = 20.0, preroll_ms: int = 300):
        super().__init__(FRAME, min_speech_ms, silence_ms, max_segment_s, preroll_ms)
        self.threshold_db = threshold_db
        self.noise_floor = -70.0

    def _threshold(self) -> float:
        return max(self.threshold_db, self.noise_floor + 12.0)

    def _voiced(self, frame: np.ndarray) -> bool:
        level = rms_db(frame)
        voiced = level > self._threshold()
        if not voiced and level > -100:  # slowly track background noise
            self.noise_floor = 0.95 * self.noise_floor + 0.05 * level
        return voiced


# ----------------------------------------------------------------------------- Silero
def silero_model_path() -> Path | None:
    try:
        import faster_whisper
    except Exception:  # noqa: BLE001
        return None
    assets = Path(faster_whisper.__file__).parent / "assets"
    found = sorted(assets.glob("silero_vad*.onnx"))
    return found[-1] if found else None


@lru_cache(maxsize=1)
def _silero_session() -> Any:
    import onnxruntime

    path = silero_model_path()
    if path is None:
        raise RuntimeError("Silero VAD model not found (install faster-whisper)")
    opts = onnxruntime.SessionOptions()
    opts.inter_op_num_threads = 1
    opts.intra_op_num_threads = 1
    opts.enable_cpu_mem_arena = False
    opts.log_severity_level = 4
    return onnxruntime.InferenceSession(str(path), providers=["CPUExecutionProvider"], sess_options=opts)


def silero_available() -> bool:
    try:
        _silero_session()
        return True
    except Exception:  # noqa: BLE001
        return False


class SileroSegmenter(FrameSegmenter):
    """Silero VAD (512-sample windows, recurrent state carried across windows).

    Hysteresis: a window counts as speech above ``threshold``; once in speech it stays voiced until
    the probability falls below ``threshold - 0.15``.
    """

    engine = "silero"

    def __init__(self, threshold: float = 0.5, min_speech_ms: int = 250, silence_ms: int = 700,
                 max_segment_s: float = 20.0, preroll_ms: int = 300, energy_floor_db: float = -60.0):
        super().__init__(SILERO_WINDOW, min_speech_ms, silence_ms, max_segment_s, preroll_ms)
        self.session = _silero_session()
        self.threshold = threshold
        self.neg_threshold = max(0.05, threshold - 0.15)
        self.energy_floor_db = energy_floor_db
        self.last_prob = 0.0
        self._reset_state()

    def _reset_state(self) -> None:
        self._h = np.zeros((1, 1, 128), dtype=np.float32)
        self._c = np.zeros((1, 1, 128), dtype=np.float32)
        self._context = np.zeros((1, SILERO_CONTEXT), dtype=np.float32)

    def probability(self, frame: np.ndarray) -> float:
        window = frame.astype(np.float32).reshape(1, -1)
        x = np.concatenate([self._context, window], axis=1)
        out, self._h, self._c = self.session.run(None, {"input": x, "h": self._h, "c": self._c})
        self._context = window[:, -SILERO_CONTEXT:]
        return float(np.asarray(out).reshape(-1)[0])

    def _voiced(self, frame: np.ndarray) -> bool:
        if rms_db(frame) < self.energy_floor_db:  # digital silence: skip the network
            self.last_prob = 0.0
            return False
        p = self.probability(frame)
        self.last_prob = p
        return p >= (self.neg_threshold if self._in_speech else self.threshold)


def build_segmenter(engine: str, *, threshold_db: float = -42.0, speech_prob: float = 0.5, min_speech_ms: int = 300,
                    silence_ms: int = 700, max_segment_s: float = 20.0) -> FrameSegmenter:
    """``engine``: "silero" or "energy". Falls back to energy when Silero can't be loaded."""
    if engine == "silero":
        try:
            return SileroSegmenter(speech_prob, min(min_speech_ms, 250), silence_ms, max_segment_s)
        except Exception as e:  # noqa: BLE001
            log.warning("Silero VAD unavailable (%s); using the energy VAD", e)
    return Segmenter(threshold_db, min_speech_ms, silence_ms, max_segment_s)

"""Speech-to-text engines.

``FasterWhisperSTT`` wraps faster-whisper (MIT) running OpenAI Whisper weights (MIT) through
CTranslate2 (MIT), on CPU or GPU, fully offline once the model is cached.
"""
from __future__ import annotations

import asyncio
import re
import threading
from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass
from typing import Any, Callable

import numpy as np

from .languages import SAME_SPOKEN, pick_language, speech_plan

# Phrases Whisper is known to invent on silence or noise.
_HALLUCINATIONS = {
    "thank you.", "thank you", "thanks for watching!", "thanks for watching.", "you", "bye.", ".",
    "subtitles by the amara.org community", "please subscribe.", "thank you for watching.",
}


@dataclass
class Transcription:
    text: str
    language: str = ""
    confidence: float = 1.0


class STT(ABC):
    name = "stt"

    @abstractmethod
    async def transcribe(self, audio: np.ndarray, *, language: str | None = None, hotwords: str | None = None,
                         translate: bool = False) -> Transcription: ...

    async def warmup(self) -> None:
        return None

    def health(self) -> dict[str, Any]:
        return {"ok": True}


class FasterWhisperSTT(STT):
    name = "faster-whisper"

    def __init__(self, model: str = "small", device: str = "auto", compute_type: str = "int8", beam_size: int = 1,
                 download_root: str | None = None, local_files_only: bool = False):
        self.model_name = model
        self.local_files_only = local_files_only  # desktop app: models come from the first-run setup only
        self.device = device
        self.compute_type = compute_type
        self.beam_size = beam_size
        self.download_root = download_root
        self._model = None
        self._lock = threading.Lock()
        self._error: str | None = None

    def _load(self):
        with self._lock:
            if self._model is None:
                try:
                    from faster_whisper import WhisperModel
                    self._model = WhisperModel(self.model_name, device=self.device, compute_type=self.compute_type,
                                               download_root=self.download_root, local_files_only=self.local_files_only)
                    self._error = None
                except Exception as e:  # noqa: BLE001
                    self._error = ("the speech recognition model is not downloaded yet (finish setup)"
                                   if self.local_files_only else str(e))
                    raise
        return self._model

    async def warmup(self) -> None:
        await asyncio.to_thread(self._load)

    def _decode(self, model, audio: np.ndarray, language: str | None, hotwords: str | None, translate: bool):  # noqa: ANN001,ANN202
        return model.transcribe(
            audio,
            language=language or None,
            task="translate" if translate else "transcribe",
            beam_size=self.beam_size,
            vad_filter=True,
            condition_on_previous_text=False,
            hotwords=hotwords or None,
            without_timestamps=True,
        )

    def _run(self, audio: np.ndarray, language: str | None, hotwords: str | None, translate: bool) -> Transcription:
        model = self._load()
        forced, candidates = speech_plan(language)
        segments, info = self._decode(model, audio, forced, hotwords, translate)
        detected = getattr(info, "language", "") or ""
        if candidates and detected not in candidates:
            # a mixed meeting (e.g. Hindi + English): Whisper picked another language (often Urdu, whose
            # script Hindi readers can't use, or Welsh for Indian English). Decoding is lazy, so nothing
            # was decoded yet: decode again in the likelier of the meeting's two languages.
            probs = getattr(info, "all_language_probs", None) or [(detected, 1.0)]
            detected = pick_language(probs, candidates)
            segments, info = self._decode(model, audio, detected, hotwords, translate)
        elif candidates:
            detected = SAME_SPOKEN.get(detected, detected)
        parts: list[str] = []
        probs_: list[float] = []
        for seg in segments:
            if seg.no_speech_prob > 0.6 and seg.avg_logprob < -1.0:
                continue
            parts.append(seg.text.strip())
            probs_.append(float(np.exp(seg.avg_logprob)))
        text = re.sub(r"\s+", " ", " ".join(parts)).strip()
        if text.lower() in _HALLUCINATIONS and audio.size < 16000 * 2.5:
            text = ""
        return Transcription(text=text, language=detected if candidates else (detected or forced or ""),
                             confidence=float(np.mean(probs_)) if probs_ else 0.0)

    async def transcribe(self, audio: np.ndarray, *, language: str | None = None, hotwords: str | None = None,
                         translate: bool = False) -> Transcription:
        return await asyncio.to_thread(self._run, audio, language, hotwords, translate)

    def health(self) -> dict[str, Any]:
        return {"ok": self._error is None, "model": self.model_name, "loaded": self._model is not None,
                **({"error": self._error} if self._error else {})}


class FakeSTT(STT):
    """Returns scripted transcripts, one per utterance (or via a callable)."""

    name = "fake"

    def __init__(self, script: list[str] | Callable[[np.ndarray], str] | None = None, language: str = "en"):
        self._fn = script if callable(script) else None
        self._queue: deque[str] = deque(script or []) if not callable(script) else deque()
        self.language = language

    def push(self, text: str) -> None:
        self._queue.append(text)

    async def transcribe(self, audio: np.ndarray, *, language: str | None = None, hotwords: str | None = None,
                         translate: bool = False) -> Transcription:
        if self._fn:
            return Transcription(self._fn(audio), self.language)
        text = self._queue.popleft() if self._queue else ""
        return Transcription(text=text, language=self.language)

    def health(self) -> dict[str, Any]:
        return {"ok": True, "model": "fake (scripted transcripts; demo/test mode)"}


def build_stt(settings) -> STT:  # noqa: ANN001
    if settings.stt_backend == "fake":
        return FakeSTT()
    if settings.stt_backend == "faster-whisper":
        return FasterWhisperSTT(settings.whisper_model, settings.whisper_device, settings.whisper_compute_type,
                                settings.whisper_beam_size, download_root=str(settings.data_dir / "whisper"))
    raise ValueError(f"unknown stt backend {settings.stt_backend!r}")

"""Text-to-speech engines.

Piper (https://github.com/rhasspy/piper) and espeak-ng are run as separate programs, so
this project does not link against them (espeak-ng is GPL-3.0; see THIRD_PARTY_LICENSES.md).
"""
from __future__ import annotations

import asyncio
import os
import re
import shutil
import tempfile
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .audio import read_wav_bytes, to_wav_bytes


@dataclass
class Speech:
    wav: bytes
    duration_s: float


def speakable(text: str, max_chars: int = 450) -> str:
    """Turn a chat-style answer into something pleasant to hear."""
    text = re.sub(r"\[(\d+)\]", "", text)  # citation markers
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"[*_`#>]+", "", text)
    text = re.sub(r"^\s*[-•]\s*", "", text, flags=re.M)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > max_chars:
        cut = text[:max_chars]
        end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
        text = cut[: end + 1] if end > max_chars // 3 else cut.rsplit(" ", 1)[0] + "."
    return text


class TTS(ABC):
    name = "tts"

    @abstractmethod
    async def synthesize(self, text: str) -> Speech: ...

    def health(self) -> dict[str, Any]:
        return {"ok": True}


async def _run(cmd: list[str], stdin: bytes | None = None, timeout: float = 60) -> bytes:
    proc = await asyncio.create_subprocess_exec(*cmd, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                                                stderr=asyncio.subprocess.PIPE)
    try:
        out, err = await asyncio.wait_for(proc.communicate(stdin), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        raise RuntimeError(f"{cmd[0]} timed out")
    if proc.returncode != 0:
        raise RuntimeError(f"{cmd[0]} failed ({proc.returncode}): {err.decode(errors='replace')[-400:]}")
    return out


def _speech_from_file(path: str) -> Speech:
    data = Path(path).read_bytes()
    audio, rate = read_wav_bytes(data)
    return Speech(wav=data, duration_s=audio.size / rate)


class PiperTTS(TTS):
    """Piper (MIT) run as a separate program. ``MA_PIPER_BINARY`` points at it (the desktop app bundles
    it as a sidecar). With a ``fallback`` engine, speech still works while Piper or its voice is
    missing (e.g. before the first-run download has finished)."""

    name = "piper"

    def __init__(self, binary: str, voice: str, speaker: int | None = None, length_scale: float = 1.0,
                 fallback: TTS | None = None):
        self.binary = binary
        self.voice = voice
        self.speaker = speaker
        self.length_scale = length_scale
        self.fallback = fallback

    def _binary_path(self) -> str | None:
        return shutil.which(self.binary) or (self.binary if Path(self.binary).is_file() else None)

    def usable(self) -> bool:
        return self._binary_path() is not None and Path(self.voice).is_file()

    async def synthesize(self, text: str) -> Speech:
        if self.fallback is not None and not self.usable():
            return await self.fallback.synthesize(text)
        fd, path = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            cmd = [self.binary, "--model", self.voice, "--output_file", path, "--length_scale", str(self.length_scale)]
            if self.speaker is not None:
                cmd += ["--speaker", str(self.speaker)]
            await _run(cmd, stdin=text.encode())
            return _speech_from_file(path)
        finally:
            Path(path).unlink(missing_ok=True)

    def health(self) -> dict[str, Any]:
        binary = self._binary_path()
        voice_ok = Path(self.voice).exists()
        err = None if binary and voice_ok else ("piper binary not found" if not binary else f"voice model missing: {self.voice}")
        if err and self.fallback is not None:
            fb = self.fallback.health()
            return {"ok": bool(fb.get("ok")), "voice": Path(self.voice).name, "fallback": self.fallback.name,
                    "error": err if fb.get("ok") else f"{err}; fallback: {fb.get('error', 'unavailable')}"}
        return {"ok": err is None, "voice": Path(self.voice).name, **({"error": err} if err else {})}


class EspeakTTS(TTS):
    name = "espeak-ng"

    def __init__(self, voice: str = "en-us", binary: str = "espeak-ng"):
        self.voice = voice
        self.binary = binary

    async def synthesize(self, text: str) -> Speech:
        fd, path = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            await _run([self.binary, "-v", self.voice, "-s", "165", "-w", path, "--stdin"], stdin=text.encode())
            return _speech_from_file(path)
        finally:
            Path(path).unlink(missing_ok=True)

    def health(self) -> dict[str, Any]:
        ok = shutil.which(self.binary) is not None
        return {"ok": ok, "voice": self.voice, **({} if ok else {"error": "espeak-ng not installed"})}


class FakeTTS(TTS):
    """A short tone whose length follows the text, for tests and model-free demos."""

    name = "fake"

    def __init__(self):
        self.spoken: list[str] = []

    async def synthesize(self, text: str) -> Speech:
        self.spoken.append(text)
        rate = 16000
        dur = min(4.0, 0.3 + 0.02 * len(text))
        t = np.arange(int(rate * dur)) / rate
        audio = 0.3 * np.sin(2 * np.pi * 440 * t) * np.minimum(1, np.minimum(t, dur - t) * 20)
        return Speech(wav=to_wav_bytes(audio.astype(np.float32), rate), duration_s=dur)


def build_tts(settings) -> TTS:  # noqa: ANN001
    if settings.tts_backend == "piper":
        return PiperTTS(settings.piper_binary, settings.piper_voice, settings.piper_speaker,
                        fallback=EspeakTTS(settings.espeak_voice))
    if settings.tts_backend == "espeak":
        return EspeakTTS(settings.espeak_voice)
    if settings.tts_backend == "fake":
        return FakeTTS()
    raise ValueError(f"unknown tts backend {settings.tts_backend!r}")

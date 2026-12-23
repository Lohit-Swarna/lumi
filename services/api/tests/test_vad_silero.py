"""Silero VAD on real synthesized speech (espeak-ng)."""
import numpy as np
import pytest

from app.speech.audio import SAMPLE_RATE
from app.speech.vad import Segmenter, SileroSegmenter, build_segmenter, silero_available

pytestmark = pytest.mark.skipif(not silero_available(), reason="faster-whisper/onnxruntime (Silero VAD) not installed")


def noise(seconds: float, amp: float = 0.01, seed: int = 1) -> np.ndarray:
    return np.random.default_rng(seed).normal(0, amp, int(seconds * SAMPLE_RATE)).astype(np.float32)


def feed_in_chunks(seg, audio: np.ndarray, chunk: int = 4096) -> list:
    out = []
    for i in range(0, audio.size, chunk):
        out += seg.feed(audio[i:i + chunk])
    return out


def test_silero_finds_utterances_in_real_speech(speech):
    a = speech("Hello everyone, welcome to the weekly planning meeting.")
    b = speech("Hey Lumi, what is the capital of France?")
    stream = np.concatenate([noise(1.0), a, noise(1.2), b, noise(1.5)])
    seg = SileroSegmenter(threshold=0.5, silence_ms=700)
    utts = feed_in_chunks(seg, stream)
    assert len(utts) == 2, [(u.start_s, u.duration_s) for u in utts]
    a_start, b_start = 1.0, 1.0 + a.size / SAMPLE_RATE + 1.2
    assert abs(utts[0].start_s - a_start) < 0.5
    assert abs(utts[1].start_s - b_start) < 0.5
    # most of each phrase is inside its utterance
    assert utts[0].duration_s >= 0.7 * a.size / SAMPLE_RATE
    assert utts[1].duration_s >= 0.7 * b.size / SAMPLE_RATE


def test_silero_ignores_silence_noise_and_tones():
    seg = SileroSegmenter()
    t = np.arange(int(2.0 * SAMPLE_RATE)) / SAMPLE_RATE
    hum = (0.2 * np.sin(2 * np.pi * 60 * t)).astype(np.float32)  # mains hum
    stream = np.concatenate([np.zeros(SAMPLE_RATE, np.float32), noise(3.0, 0.02), hum, noise(2.0, 0.05, seed=7)])
    assert feed_in_chunks(seg, stream) == []
    assert seg.flush() is None


def test_silero_respects_max_length_and_window_size(speech):
    words = speech("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen")
    seg = SileroSegmenter(max_segment_s=1.5, silence_ms=2000)
    utts = feed_in_chunks(seg, np.concatenate([words, noise(0.5)]), chunk=1600)
    tail = seg.flush()
    utts += [tail] if tail else []
    assert len(utts) >= 2
    assert all(u.duration_s <= 1.5 + 0.04 for u in utts)
    assert seg.frame == 512  # 32 ms windows at 16 kHz


def test_energy_engine_is_fooled_by_noise_silero_is_not(speech):
    # loud broadband noise bursts: the energy VAD triggers, Silero doesn't
    bursts = np.concatenate([noise(0.5, 0.001), noise(1.0, 0.2, seed=3), noise(1.0, 0.001)])
    assert len(feed_in_chunks(Segmenter(threshold_db=-40), bursts)) == 1
    assert feed_in_chunks(SileroSegmenter(), bursts) == []


def test_build_segmenter_selects_engine():
    assert build_segmenter("silero").engine == "silero"
    assert build_segmenter("energy").engine == "energy"

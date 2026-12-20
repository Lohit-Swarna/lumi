import numpy as np

from app.speech.audio import SAMPLE_RATE, read_wav_bytes, resample, rms_db, to_wav_bytes
from app.speech.tts import speakable
from app.speech.vad import Segmenter


def tone(seconds: float, amp: float = 0.3, freq: float = 220.0) -> np.ndarray:
    t = np.arange(int(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def silence(seconds: float) -> np.ndarray:
    return (np.random.default_rng(0).normal(0, 0.0005, int(seconds * SAMPLE_RATE))).astype(np.float32)


def test_wav_roundtrip_and_resample():
    a = tone(0.5)
    back, rate = read_wav_bytes(to_wav_bytes(a))
    assert rate == SAMPLE_RATE and abs(back.size - a.size) == 0
    assert np.allclose(back, a, atol=1e-3)
    r = resample(a, SAMPLE_RATE, 48000)
    assert abs(r.size - a.size * 3) <= 1
    assert rms_db(np.zeros(10)) < -100


def test_segmenter_splits_utterances_fed_in_small_chunks():
    stream = np.concatenate([silence(1.0), tone(1.2), silence(1.0), tone(0.8), silence(1.5)])
    seg = Segmenter(threshold_db=-40, min_speech_ms=200, silence_ms=500)
    utts = []
    for i in range(0, stream.size, 4096):  # like the browser's 256 ms chunks
        utts += seg.feed(stream[i:i + 4096])
    assert len(utts) == 2
    # each utterance starts up to 300 ms early (pre-roll keeps the first syllable)
    assert 0.65 <= utts[0].start_s <= 1.0
    assert 1.2 <= utts[0].duration_s <= 1.9
    assert 2.85 <= utts[1].start_s <= 3.2


def test_segmenter_ignores_short_clicks_and_caps_length():
    seg = Segmenter(threshold_db=-40, min_speech_ms=300, silence_ms=500, max_segment_s=2.0)
    assert seg.feed(np.concatenate([silence(0.5), tone(0.1), silence(1.0)])) == []
    utts = seg.feed(tone(5.0))
    assert len(utts) == 2 and all(u.duration_s <= 2.05 for u in utts)
    tail = seg.flush()
    assert tail is not None


def test_speakable_strips_citations_and_links():
    s = speakable("Paris is the capital [1]. See https://example.org for **more**.\n- point", 200)
    assert "[1]" not in s and "http" not in s and "*" not in s
    long = speakable("A sentence. " * 100, 60)
    assert len(long) <= 60 and long.endswith(".")

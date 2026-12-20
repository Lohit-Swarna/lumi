import shutil
import stat
import sys
import types

import numpy as np
import pytest

from app.speech.audio import read_wav_bytes
from app.speech.stt import FasterWhisperSTT
from app.speech.tts import EspeakTTS, PiperTTS


async def test_piper_cli_invocation(tmp_path):
    """PiperTTS drives the real piper CLI contract: text on stdin, --model, --output_file."""
    fake = tmp_path / "piper"
    fake.write_text(f"""#!{sys.executable}
import sys, wave
args = sys.argv[1:]
out = args[args.index('--output_file') + 1]
assert args[args.index('--model') + 1].endswith('voice.onnx')
text = sys.stdin.read()
with wave.open(out, 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050)
    w.writeframes(b'\\x00\\x10' * 220 * len(text))
""")
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    (tmp_path / "voice.onnx").write_bytes(b"x")
    tts = PiperTTS(str(fake), str(tmp_path / "voice.onnx"))
    speech = await tts.synthesize("hello world")
    audio, rate = read_wav_bytes(speech.wav)
    assert rate == 22050 and abs(speech.duration_s - 0.11) < 0.01
    assert tts.health()["ok"]
    assert not PiperTTS("/nope/piper", "/nope.onnx").health()["ok"]


@pytest.mark.skipif(shutil.which("espeak-ng") is None, reason="espeak-ng not installed")
async def test_espeak_produces_speech():
    speech = await EspeakTTS().synthesize("Hello from the meeting assistant.")
    audio, rate = read_wav_bytes(speech.wav)
    assert rate > 8000 and speech.duration_s > 1.0 and np.abs(audio).max() > 0.1


async def test_faster_whisper_wrapper_filters_hallucinations(monkeypatch):
    class Seg:
        def __init__(self, text, nsp=0.1, lp=-0.2):
            self.text, self.no_speech_prob, self.avg_logprob = text, nsp, lp

    calls = {}

    class Model:
        def __init__(self, name, **kw):
            calls["init"] = (name, kw)

        def transcribe(self, audio, **kw):
            calls["kw"] = kw
            if audio.size < 16000:
                return iter([Seg(" Thank you.")]), types.SimpleNamespace(language="en")
            return iter([Seg(" Hey Nova,"), Seg(" what time is it?"), Seg(" noise", nsp=0.9, lp=-1.5)]), \
                types.SimpleNamespace(language="en")

    monkeypatch.setitem(sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=Model))
    stt = FasterWhisperSTT("tiny", device="cpu")
    tr = await stt.transcribe(np.zeros(32000, dtype=np.float32), hotwords="Nova")
    assert tr.text == "Hey Nova, what time is it?" and tr.language == "en"
    assert calls["kw"]["hotwords"] == "Nova" and calls["kw"]["vad_filter"] is True
    assert (await stt.transcribe(np.zeros(8000, dtype=np.float32))).text == ""  # classic silence hallucination
    assert stt.health()["loaded"]

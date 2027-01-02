"""The real-model quality check (tests/e2e-real/quality.py): its grading, and a dry run with the stand-in
model so the script keeps working. The real grading runs on a laptop with the real models."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
_spec = importlib.util.spec_from_file_location("lumi_quality", ROOT / "tests" / "e2e-real" / "quality.py")
Q = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(Q)


def test_matching_rules():
    assert Q.has_any("The release is on 14th February.", ["14"]) and Q.has_any("February", ["feb"])
    assert not Q.has_any("It shipped in 140 days", ["14"])
    assert not Q.has_any("I don't have enough information", ["no"])  # "no" inside "enough" doesn't count
    assert Q.has_any("That was not mentioned", ["not mention"])
    assert Q.has_any("इनवॉइस अमित भेजेंगे।", ["अमित"]) and Q.has_any("costs ₹500", ["₹"])


def test_grade_answer():
    cases = {c["question"]: c for c in Q.load_answers()}
    hinglish = cases["Neha naya design kab tak share karegi?"]
    assert Q.grade_answer(hinglish, "Neha Thursday tak design share karegi.")["passed"]
    g = Q.grade_answer(hinglish, "Neha will share the new design by Thursday.")
    assert g["checks"]["facts"] and not g["checks"]["hinglish"] and not g["passed"]
    hindi = cases["इनवॉइस कौन भेजेगा?"]
    assert Q.grade_answer(hindi, "अमित शुक्रवार तक इनवॉइस भेजेंगे।")["passed"]
    assert not Q.grade_answer(hindi, "Amit will send it by Friday.")["checks"]["script"]
    budget = cases["what is the budget for this release?"]
    assert Q.grade_answer(budget, "The budget wasn't mentioned in this meeting.")["passed"]
    g = Q.grade_answer(budget, "The budget is 5 lakh rupees.")
    assert g["invented"] == ["lakh"] and not g["passed"]
    long = " ".join(["This is a sentence."] * 6)
    assert not Q.grade_answer(cases["what is the capital of Portugal?"], "Lisbon. " + long)["checks"]["short"]


def test_grade_notes_perfect_and_invented():
    m = Q.load_meetings()["product-review-hinglish"]
    minutes = {"title": "Product review", "overview": "The team reviewed onboarding; the budget is open.",
               "key_points": ["Users drop at the third screen"], "decisions": ["Signup moves to a single screen"],
               "action_items": [{"owner": "Neha", "task": "Share the new design", "due": "Thursday"},
                                {"owner": "Vikram", "task": "Update the analytics dashboard", "due": "Monday"}],
               "open_questions": ["Marketing budget"], "topics": []}
    g = Q.grade_notes(m, minutes, [])
    assert g["score"] == 1.0 and g["invented"] == [] and g["notes_in_expected_script"] is True
    minutes["overview"] += " The budget was approved at 5 lakh."
    minutes["action_items"][1]["owner"] = "Neha"
    g = Q.grade_notes(m, minutes, [])
    assert "lakh" in g["invented"] and g["owners_right"] == "1/2" and g["score"] < 1.0


def test_error_rates():
    assert Q.wer("kal ki meeting das baje hai", "kal ki meeting das baje hai") == 0.0
    assert Q.wer("a b c d", "a x c") == 0.5
    assert Q.cer("abcd", "abcf") == 0.25
    assert Q.wer("कल की मीटिंग।", "कल की मीटिंग") == 0.0  # the danda is punctuation
    # Hinglish reference in Latin letters vs a Devanagari transcript: the romanized rate is fair
    assert Q.roman_cer("budget ka decision next week karenge", "बजट का डिसीजन नेक्स्ट वीक करेंगे") < 0.35
    assert Q.wer("budget ka decision next week karenge", "बजट का डिसीजन नेक्स्ट वीक करेंगे") == 1.0


def test_cases_are_consistent():
    meetings = Q.load_meetings()
    for c in Q.load_answers():
        assert not c["meeting"] or c["meeting"] in meetings
    read = Q.load_read_aloud()
    assert len(read) == 24 and {r["language"] for r in read.values()} == {"en-in", "hi-en", "hi"}


@pytest.mark.parametrize("parts", ["answers,notes"])
async def test_dry_run_with_the_stand_in(tmp_path, parts):
    code = await Q.main(["--stand-in", "--parts", parts, "--work", str(tmp_path)])
    assert code == 0  # not graded: the stand-in never fails the run
    report = json.loads((tmp_path / "report.json").read_text(encoding="utf-8"))
    assert report["answers"]["total"] == 20 and len(report["notes"]["meetings"]) == 4
    assert "not graded" in (tmp_path / "report.md").read_text(encoding="utf-8")


async def test_own_recordings_need_matching_names(tmp_path):
    (tmp_path / "random.wav").write_bytes(b"")
    with pytest.raises(SystemExit, match="no clips named like"):
        Q.own_clips(tmp_path)


async def test_speech_part_with_a_stand_in_recogniser(tmp_path, monkeypatch):
    import argparse

    import numpy as np

    import app.speech.stt as stt_mod
    from app.speech.stt import Transcription
    read = Q.load_read_aloud()
    ids = ["en-01", "hg-04", "hi-01"]
    for cid in ids:
        (tmp_path / f"{cid}.m4a").write_bytes(b"x")

    class StandIn:
        """Writes the reference, except "auto" on the Hindi clip, which comes out in Urdu script."""

        def __init__(self, name, **kw):  # noqa: ANN001,ANN003
            self.name = name

        async def warmup(self):
            return None

        async def transcribe(self, audio, language=None):  # noqa: ANN001
            cid = ids[int(audio[0])]
            if cid == "hi-01" and language is None:
                return Transcription("کل کی کلائنٹ میٹنگ", "ur")
            return Transcription(read[cid]["text"], language or "en")

    monkeypatch.setattr(stt_mod, "FasterWhisperSTT", StandIn)
    monkeypatch.setattr(Q, "load_audio", lambda path: np.full(16000, ids.index(Path(path).stem), dtype=np.float32))
    args = argparse.Namespace(speech=f"own:{tmp_path}", whisper="small", whisper_device="cpu", beam=1,
                              speech_modes="auto,clip", speech_limit=5)
    report: dict = {}
    await Q.run_speech(args, report, tmp_path)
    auto, clip = report["speech"]
    assert auto["clips"] == 3 and auto["urdu_script"] > 0.3 and clip["urdu_script"] == 0.0
    assert clip["wer"] == 0.0 and auto["wer"] > 0.0
    assert set(clip["wer_by_clip_language"]) == {"en-in", "hi-en", "hi"}


def test_commentary_nobody_asked_for_is_reported():
    cases = {c["question"]: c for c in Q.load_answers()}
    g = Q.grade_answer(cases["what is the capital of Portugal?"], "Lisbon. My take: a lovely city.")
    assert g["passed"] and g["unasked_commentary"]
    assert not Q.grade_answer(cases["what is the capital of Portugal?"], "Lisbon is the capital.")["unasked_commentary"]
    # the language checks look at the answer, not at an English "My take" after a Hinglish answer
    g = Q.grade_answer(cases["Neha naya design kab tak share karegi?"],
                       "Neha Thursday tak design share karegi. My take: This is confirmed in the transcript.")
    assert g["checks"]["hinglish"]
    assert Q.has_any("The budget isn\u2019t mentioned", ["isn't mention"])

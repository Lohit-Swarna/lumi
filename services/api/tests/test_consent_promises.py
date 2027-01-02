"""Consent you can show (v5): what Lumi promises in docs/privacy/what-lumi-keeps.md, checked in code.

Each test names the promise it guards. If one fails, either the code broke a promise or the page must
change: never change one without the other."""
from __future__ import annotations

import re
import time
from pathlib import Path

import pytest

from app.runtime_settings import RuntimeSettings
from app.services import session as S

from .test_v4_intelligence import OWNER, client, detail, poll, session_of, sign_in, start, stop  # noqa: F401

APP = Path(__file__).resolve().parents[1] / "app"
DOC = Path(__file__).resolve().parents[3] / "docs" / "privacy" / "what-lumi-keeps.md"


# ------------------------------------------------------------------ "Lumi asks before it joins"
def test_defaults_ask_first():
    rt = RuntimeSettings()
    assert rt.companion.join_policy == "ask"  # a meeting Lumi notices waits for "Can I join in?"
    assert rt.companion.remind_consent is True
    assert rt.privacy.require_consent is True
    assert rt.assistant.voice_replies is False  # it writes; speaking is opt-in
    assert rt.tools.web_search == "ask" and rt.tools.share_recap == "ask"
    assert rt.guests.mode == "notes_only"  # with outside guests Lumi only takes notes


# ------------------------------------------------------------------ "Lumi builds no voiceprints"
VOICEPRINT_LIBRARIES = ("pyannote", "speechbrain", "resemblyzer", "wespeaker", "nemo.collections.asr", "titanet",
                        "ecapa", "speaker_embedding", "voiceprint")


def test_no_voiceprint_code():
    """Speaker names come from the meeting app's own "who is talking" indicator (or "You"/"Others" for
    this computer's microphone and speakers); no code computes voice embeddings."""
    hits = []
    for py in APP.rglob("*.py"):
        text = py.read_text(encoding="utf-8").lower()
        for lib in VOICEPRINT_LIBRARIES:
            if re.search(rf"\b(import|from)\s+{re.escape(lib)}", text) or f"{lib}(" in text:
                hits.append(f"{py.relative_to(APP)}: {lib}")
    assert hits == []


# ------------------------------------------------------------------ "No audio is stored"
def test_no_code_writes_audio_files():
    """Audio goes from the capture to speech recognition in memory. The only audio Lumi makes is its own
    spoken answer, sent to the call and not written to disk."""
    writers = []
    for py in APP.rglob("*.py"):
        text = py.read_text(encoding="utf-8")
        for m in re.finditer(r"open\([^)]*\.(wav|pcm|mp3|ogg|webm|flac|m4a)[\"']", text):
            writers.append(f"{py.relative_to(APP)}: {m.group(0)}")
        if re.search(r"\bsoundfile\.write|\bwavfile\.write|\bwave\.open\((?!buf\b|io\.BytesIO)[^)]*[\"']wb?[\"']", text):
            writers.append(f"{py.relative_to(APP)}: writes a sound file")
    assert writers == []


# ------------------------------------------------------------------ the page says what the code does
def test_the_page_exists_and_names_its_checks():
    text = DOC.read_text(encoding="utf-8")
    for promise in ("asks before it joins", "says it is an AI", "No audio", "voiceprint", "stop listening",
                    "joins late", "सुनना बंद करो", "Delete all my data"):
        assert promise.lower() in text.lower(), promise
    for name in re.findall(r"`(test_\w+)`", text):  # every test the page cites exists
        assert any(name in p.read_text(encoding="utf-8") for p in Path(__file__).parent.glob("test_*.py")), name


# ------------------------------------------------------------------ "People who join late are told too"
@pytest.fixture
def fast_late_notice(monkeypatch):
    monkeypatch.setattr(S, "LATE_NOTICE_GRACE_S", 0.2)
    monkeypatch.setattr(S, "LATE_NOTICE_BATCH_S", 0.2)
    monkeypatch.setattr(S, "LATE_NOTICE_GAP_S", 0.0)


def late(bot) -> list[str]:  # noqa: ANN001
    return [c for c in bot.chat if "join" not in c.lower() and "no audio is saved" in c.lower()
            and c.startswith("Hi ") and "I'm Lumi, an AI assistant taking notes in" in c.replace(" for Lohitt Kumar", "")]


def test_late_joiners_get_a_notice(client, services, fast_late_notice):  # noqa: F811
    sign_in(services)
    mid, bot = start(client)
    assert poll(lambda: bot.chat)
    client.portal.call(bot.cb.on_participants, ["Priya", "Lohitt Kumar", "Lumi"])  # there when Lumi joined
    time.sleep(0.5)
    client.portal.call(bot.cb.on_participants, ["Priya", "Lohitt Kumar", "Lumi", "Sam", "Asha"])
    assert poll(lambda: late(bot), timeout=5)
    notice = late(bot)[0]
    assert notice.startswith("Hi Sam and Asha: I'm Lumi, an AI assistant taking notes for Lohitt Kumar")
    assert "Priya" not in notice and "stop listening" in notice and "No audio is saved" in notice
    # the same people again (a list refresh) and Lumi itself: no new notice
    client.portal.call(bot.cb.on_participants, ["Priya", "Sam", "Asha", "Lumi"])
    time.sleep(0.6)
    assert len(late(bot)) == 1
    stop(client, mid)


def test_late_notice_in_hindi_and_not_when_silent_or_stopped(client, services, fast_late_notice):  # noqa: F811
    mid, bot = start(client, language="hi-en")
    assert poll(lambda: bot.chat)
    time.sleep(0.3)
    client.portal.call(bot.cb.on_participants, ["Rahul"])
    assert poll(lambda: any(c.startswith("Hi Rahul:") for c in bot.chat), timeout=5)
    assert any("सुनना बंद करो" in c for c in bot.chat if c.startswith("Hi Rahul:"))
    stop(client, mid)

    mid, bot = start(client, response_policy="silent")
    time.sleep(0.3)
    client.portal.call(bot.cb.on_participants, ["Rahul"])
    time.sleep(0.6)
    assert bot.chat == []  # silent: nothing is ever posted
    stop(client, mid)


def test_late_notice_names_are_capped(client, services):  # noqa: F811
    mid, _ = start(client)
    s = session_of(client, mid)
    text = s.late_notice_text([f"Person {i}" for i in range(8)])
    assert text.startswith("Hi Person 0, Person 1, Person 2, Person 3, Person 4 and everyone who just joined:")
    assert s.late_notice_text(["Sam"]).startswith("Hi Sam: I'm Lumi")
    stop(client, mid)

"""Hindi, Hinglish and Indian English, offline (v5): speech language modes, the wake word and
"stop listening" in Hindi, replies in the language and script of the question, notes in English for
mixed meetings and the Hindi join notice."""
from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pytest

from app.agent import prompts as P
from app.agent.agent import MeetingAgent, fast_route
from app.agent.wake import AddressDetector, is_stop_request
from app.llm.fake import FakeLLM
from app.speech.languages import (HINGLISH, hinglish_score, is_hinglish, is_indian, notes_language, pick_language,
                                  reply_language, romanize, script_of, speaks_hindi, speech_plan)
from app.speech.stt import FasterWhisperSTT

from .test_v4_intelligence import client, detail, poll, say, start, stop  # noqa: F401  (fixtures)


# ================================================================== language modes
@pytest.mark.parametrize("code,plan", [
    ("", (None, ())), ("auto", (None, ())), ("hi", ("hi", ())), ("en", ("en", ())), ("en-in", ("en", ())),
    ("hi-en", (None, ("hi", "en"))), ("en-hi", (None, ("hi", "en"))), ("ur-en", (None, ("hi", "en"))),
    ("ta-en", (None, ("ta", "en"))), ("pt-br", ("pt", ())), ("fr-en", ("fr", ())),
])
def test_speech_plan(code, plan):
    assert speech_plan(code) == plan


def test_indian_and_hindi_meetings():
    assert is_indian("hi") and is_indian("hi-en") and is_indian("en-in") and is_indian("ta-en")
    assert not is_indian("") and not is_indian("en") and not is_indian("fr")
    assert speaks_hindi("hi") and speaks_hindi("hi-en") and not speaks_hindi("ta-en") and not speaks_hindi("en-in")


def test_pick_language_counts_urdu_as_hindi():
    # Whisper's favourite mistake on Hindi speech: Urdu first, Hindi a little lower
    assert pick_language([("ur", 0.45), ("en", 0.30), ("hi", 0.20)], ("hi", "en")) == "hi"
    assert pick_language({"cy": 0.6, "en": 0.3, "hi": 0.05}, ("hi", "en")) == "en"
    assert pick_language([], ("hi", "en")) == "hi"  # nothing to go by: the first one


# ================================================================== speech recognition with a mixed mode
class _Seg(SimpleNamespace):
    pass


class FakeWhisperModel:
    """Stands in for faster-whisper's WhisperModel: detection like Whisper's, lazy segments."""

    def __init__(self, detected: str, probs: list[tuple[str, float]], texts: dict[str | None, str]):
        self.detected, self.probs, self.texts = detected, probs, texts
        self.calls: list[str | None] = []

    def transcribe(self, audio, language=None, **kw):  # noqa: ANN001
        self.calls.append(language)
        lang = language or self.detected
        text = self.texts.get(language, self.texts.get(lang, ""))
        info = SimpleNamespace(language=lang, language_probability=0.5, all_language_probs=self.probs)

        def segments():
            yield _Seg(text=text, no_speech_prob=0.0, avg_logprob=-0.2)
        return segments(), info


def _stt(model) -> FasterWhisperSTT:  # noqa: ANN001
    stt = FasterWhisperSTT("small")
    stt._model = model
    return stt


AUDIO = np.zeros(16000 * 3, dtype=np.float32)


async def test_mixed_mode_redecodes_urdu_as_hindi():
    model = FakeWhisperModel("ur", [("ur", 0.5), ("hi", 0.3), ("en", 0.2)],
                             {None: "کل کی میٹنگ کب ہے", "hi": "कल की मीटिंग कब है"})
    tr = await _stt(model).transcribe(AUDIO, language="hi-en")
    assert tr.text == "कल की मीटिंग कब है" and tr.language == "hi"
    assert model.calls == [None, "hi"]  # detected once, decoded again in Hindi


async def test_mixed_mode_keeps_a_detection_it_allows():
    model = FakeWhisperModel("en", [("en", 0.8), ("hi", 0.2)], {None: "The launch is on Friday."})
    tr = await _stt(model).transcribe(AUDIO, language="hi-en")
    assert tr.text == "The launch is on Friday." and tr.language == "en" and model.calls == [None]


async def test_indian_english_is_never_welsh():
    model = FakeWhisperModel("cy", [("cy", 0.5), ("en", 0.4), ("hi", 0.1)],
                             {None: "Ydy'r lansiad ddydd Gwener", "en": "Is the launch on Friday"})
    tr = await _stt(model).transcribe(AUDIO, language="hi-en")
    assert tr.language == "en" and tr.text == "Is the launch on Friday"
    model = FakeWhisperModel("hi", [("hi", 0.9)], {"en": "Is the launch on Friday"})
    tr = await _stt(model).transcribe(AUDIO, language="en-in")
    assert model.calls == ["en"] and tr.language == "en"


async def test_single_language_and_auto_unchanged():
    model = FakeWhisperModel("de", [("de", 0.9)], {None: "Hallo zusammen"})
    tr = await _stt(model).transcribe(AUDIO, language=None)
    assert tr.language == "de" and model.calls == [None]
    model = FakeWhisperModel("hi", [("hi", 0.9)], {"hi": "नमस्ते"})
    tr = await _stt(model).transcribe(AUDIO, language="hi")
    assert tr.language == "hi" and model.calls == ["hi"]


# ================================================================== reading text
def test_romanize_for_matching():
    assert romanize("लूमी") == "lumi" and romanize("लुमी") == "lumi"
    assert romanize("सुनना बंद करो") == "sunna band karo"
    assert romanize("रिकॉर्डिंग बंद कर दो") == "rikording band kar do"
    assert romanize("क़लम") == "qalam" and romanize("ज़रूर") == "zarur"
    assert romanize("Lumi, hello") == "Lumi, hello"  # other text passes through


def test_scripts_and_hinglish():
    assert script_of("कल की मीटिंग") == "Devanagari" and script_of("hello") == "Latin"
    assert script_of("நாளை கூட்டம்") == "Tamil" and script_of("123 !") == ""
    assert is_hinglish("Lumi, kal ka deadline kya hai?")
    assert is_hinglish("budget kitna hai aur kab tak chahiye")
    assert not is_hinglish("What is the deadline for the launch?")
    assert not is_hinglish("The main point is to ship it to the team")  # "main", "to", "the" don't count
    assert hinglish_score("") == 0.0


@pytest.mark.parametrize("text,detected,expected", [
    ("कल की मीटिंग कब है?", "", "hi"),
    ("कल की मीटिंग कब है?", "mr", "mr"),
    ("Lumi, kal ka deadline kya hai?", "hi", HINGLISH),
    ("Kal ka deadline kya hai?", "en", HINGLISH),
    ("What is the deadline for the launch?", "hi", "en"),  # heard as Hindi, written in English
    ("What is the deadline for the launch?", "", ""),
    ("நாளை கூட்டம் எப்போது?", "", "ta"),
    ("Quelle est la date limite ?", "fr", "fr"),
])
def test_reply_language(text, detected, expected):
    assert reply_language(text, detected) == expected


def test_language_names_for_prompts():
    assert P.language_name("hi") == "Hindi"
    assert "Hinglish" in P.language_name(HINGLISH) and "Latin letters" in P.language_name(HINGLISH)
    assert P.language_name("hi-en").startswith("Hindi and English")
    assert P.language_name("en-in") == "English"
    for prompt in (P.ANSWER_SYSTEM, P.SUMMARY_SYSTEM, P.ROLLING_SUMMARY_SYSTEM, P.ACTION_ITEMS_SYSTEM):
        assert "Hinglish" in prompt


def test_notes_language():
    assert notes_language("hi-en") == "en" and notes_language("en-in") == "en"
    assert notes_language("hi-en", "hi") == "hi"  # Settings > Language wins for mixed meetings
    assert notes_language("hi", "en") == "hi"  # a Hindi-only meeting keeps Hindi notes, as before
    assert notes_language("", "de") == "de" and notes_language("") == ""


# ================================================================== wake word and stop in Hindi
@pytest.mark.parametrize("text,request_", [
    ("लूमी, कल की मीटिंग कब है?", "कल की मीटिंग कब है?"),
    ("अरे लूमी कल की मीटिंग कब है", "कल की मीटिंग कब है"),
    ("लुमी। बजट कितना है?", "बजट कितना है?"),
    ("Arey Lumi, budget kitna hai?", "budget kitna hai?"),
    ("Suno Lumi deadline batao", "deadline batao"),
    ("हाँ लूमी, रीकैप दो", "रीकैप दो"),
    ("Lumi, what is the capital of Portugal?", "what is the capital of Portugal?"),
])
def test_hindi_wake(text, request_):
    addr = AddressDetector("Lumi").detect(text)
    assert addr.addressed and addr.request == request_


@pytest.mark.parametrize("text", [
    "Lumi ne kaha tha ki launch Friday ko hai",
    "लूमी का जवाब सही था",
    "Are Lumi's notes ready?",  # "are" is English here: talking to a colleague
    "Lumi is a nice name",
    "gloomy day today",
    "हम कल मिलेंगे",
])
def test_hindi_not_addressed(text):
    assert not AddressDetector("Lumi").detect(text).addressed


@pytest.mark.parametrize("text", ["सुनना बंद करो", "sunna band karo please", "recording stop kar do",
                                  "notes lena band karo", "ab mat suno", "रिकॉर्डिंग बंद कर दो", "नोट्स लेना बंद करें",
                                  "stop listening"])
def test_hindi_stop(text):
    assert is_stop_request(text)


@pytest.mark.parametrize("text", ["band karo", "kal meeting band karo", "AC band karo", "mat bolo",
                                  "what did you hear"])
def test_not_a_stop(text):
    assert not is_stop_request(text)


# ================================================================== live answers: fewer model calls
@pytest.mark.parametrize("question,answered_without_router", [
    ("what did Priya say about the budget?", True),
    ("when did we agree to ship?", True),
    ("kal ke liye kya decide hua?", True),
    ("मीटिंग में क्या तय हुआ?", True),
    ("thanks Lumi", True),
    ("who is the CEO of Infosys?", False),
    ("what is the latest news on the budget we discussed?", False),
    ("what is the capital of Portugal?", False),
])
def test_fast_route(question, answered_without_router):
    route = fast_route(question)
    assert (route is not None and route.action == "answer") == answered_without_router


def test_fast_route_from_what_was_just_said():
    said = "Rahul will fix the OTP login bug by Wednesday. We shift the release to 14th February."
    assert fast_route("when is the release now?", transcript=said).action == "answer"
    assert fast_route("who is Rahul Gandhi?", transcript=said) is None  # one name in common is not enough
    assert fast_route("what is the latest release of Python?", transcript=said) is None  # needs the web
    assert fast_route("when is the release now?") is None  # nothing said yet: the model decides


def test_fast_route_without_web_search():
    assert fast_route("who is the CEO of Infosys?", search_available=False).action == "answer"


async def test_meeting_question_takes_one_model_call():
    llm = FakeLLM()
    agent = MeetingAgent(llm, None, None)
    agent.memory.add("Priya", "The budget is 4 lakh rupees and Rahul sends the deck by Monday.")
    ans = await agent.answer("what did Priya say about the budget?")
    tasks = [m[0]["content"].split("\n")[0] for m in llm.calls]
    assert tasks == ["### task: answer"] and ans.text


async def test_the_question_itself_is_not_the_meeting():
    llm = FakeLLM()
    agent = MeetingAgent(llm, None, None)
    agent.pipeline = object()  # web search available: routing matters
    agent.memory.add("Sam", "Hey Lumi, what is the capital of France?")
    route = await agent.route("what is the capital of France?")
    assert "### task: route" in llm.calls[-1][0]["content"] and route.action == "search"


async def test_hinglish_question_gets_a_hinglish_reply_instruction():
    llm = FakeLLM()
    agent = MeetingAgent(llm, None, None)
    await agent.answer("kal ke liye kya decide hua?", language="hi")
    system = llm.calls[-1][0]["content"]
    assert "Reply in Hinglish" in system and "Latin letters" in system
    await agent.answer("कल की मीटिंग कब है?")
    assert "Reply in Hindi." in llm.calls[-1][0]["content"]


# ================================================================== the meeting: notice, voice, notes
def test_hindi_meeting_notice_wake_and_stop(client, services):  # noqa: F811
    mid, bot = start(client, language="hi-en")
    assert poll(lambda: bot.chat)
    notice = bot.chat[0]
    assert "no audio is saved" in notice  # English first, then Hindi
    assert "कोई ऑडियो सेव नहीं होता" in notice and "लूमी" not in notice and "Lumi, सुनना बंद करो" in notice
    say(client, services, bot, "लूमी, सुनना बंद करो")
    assert poll(lambda: detail(client, mid)["meeting"]["status"] == "ended", timeout=10)
    assert detail(client, mid)["interactions"] == []


def test_english_meeting_notice_has_no_hindi(client, services):  # noqa: F811
    mid, bot = start(client)
    assert poll(lambda: bot.chat)
    assert "कोई ऑडियो" not in bot.chat[0]
    stop(client, mid)


def test_hinglish_voice_question_is_answered(client, services):  # noqa: F811
    mid, bot = start(client, language="hi-en", voice_replies=False)
    assert poll(lambda: bot.chat)
    say(client, services, bot, "Rahul, deck Monday tak bhej dena.")
    say(client, services, bot, "Arey Lumi, deck kab tak bhejna hai?")
    assert poll(lambda: detail(client, mid)["interactions"], timeout=10)
    it = detail(client, mid)["interactions"][0]
    assert it["question"].startswith("deck kab tak")
    stop(client, mid)


async def test_empty_minutes_are_asked_for_again():
    replies = ['{"title": "", "overview": "", "key_points": [], "decisions": [], "action_items": []}',
               '{"title": "Team sync", "overview": "Pricing was set.", "key_points": ["Pricing"], '
               '"decisions": ["500 rupees per user"], "action_items": []}']
    seen = []

    def handler(messages):
        seen.append(messages)
        return replies[len(seen) - 1]
    agent = MeetingAgent(FakeLLM(handler), None, None)
    text = "Amit: हमने तय किया कि प्राइसिंग पाँच सौ रुपये प्रति यूज़र रहेगी।\nSuresh: ठीक है, शुक्रवार तक इनवॉइस भेज देना।"
    minutes = await agent.summarize_meeting(text, "en")
    assert minutes["decisions"] == ["500 rupees per user"] and len(seen) == 2
    assert seen[1][-1]["role"] == "user" and "empty" in seen[1][-1]["content"]
    # a real answer the first time: one call
    seen.clear()
    replies.reverse()
    assert (await agent.summarize_meeting(text, "en"))["overview"] == "Pricing was set." and len(seen) == 1

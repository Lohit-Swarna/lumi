import pytest

from app.agent.wake import AddressDetector, looks_like_question, parse_chat_command


@pytest.mark.parametrize("text,addressed,request_", [
    ("Hey Lumi, what's the weather in Chennai?", True, "what's the weather in Chennai?"),
    ("lumi what is the GDP of India", True, "what is the GDP of India"),
    ("OK Lumi. Summarize the meeting.", True, "Summarize the meeting."),
    ("Hey Lumi", True, ""),
    ("So, Lumi, can you look up the release date?", True, "can you look up the release date?"),
    ("What do you think about that, Lumi?", True, "What do you think about that?"),
    ("Hey lumy, who won the match?", True, "who won the match?"),  # misheard name
    ("I asked Lumi yesterday about it.", False, ""),
    ("Lumi is a nice name for a product.", False, ""),
    ("Lumi can you check the docs", True, "can you check the docs"),
    ("Lumi is it raining in Delhi?", True, "is it raining in Delhi?"),
    ("Let's move to the next item.", False, ""),
    ("", False, ""),
])
def test_address_detection(text, addressed, request_):
    a = AddressDetector("Lumi").detect(text)
    assert a.addressed is addressed
    if addressed:
        assert a.request == request_


def test_multiword_name():
    d = AddressDetector("Meeting Buddy")
    assert d.detect("hey meeting buddy, what time is it?").request == "what time is it?"
    assert not d.detect("this meeting is long").addressed


def test_question_heuristic():
    assert looks_like_question("what about Friday")
    assert looks_like_question("Friday works?")
    assert not looks_like_question("Friday works for me.")


@pytest.mark.parametrize("text,cmd,arg", [
    ("/ask who founded Linux", "ask", "who founded Linux"),
    ("/summary", "summary", ""),
    ("/recap", "recap", ""),
    ("/actions", "actions", ""),
    ("/web latest release", "web", "latest release"),
    ("/search budget", "search", "budget"),
    ("/tr es hello there", "translate", "es hello there"),
    ("@Lumi what's 2+2?", "ask", "what's 2+2?"),
    ("Lumi: search for SearXNG docs", "ask", "search for SearXNG docs"),
    ("/help", "help", ""),
])
def test_chat_commands(text, cmd, arg):
    c = parse_chat_command(text, "Lumi")
    assert c is not None and c.command == cmd and c.argument == arg


def test_plain_chat_is_not_a_command():
    assert parse_chat_command("thanks everyone", "Lumi") is None
    assert parse_chat_command("/unknown thing", "Lumi") is None


@pytest.mark.parametrize("text,request_", [
    ("Hey Loomi, what's on the agenda?", "what's on the agenda?"),
    ("Hey Lumie, summarize the meeting.", "summarize the meeting."),
    ("Lumy, what is the GDP of India?", "what is the GDP of India?"),
    ("Hey lou me, can you look that up?", "can you look that up?"),
    ("Hey Lu me what time is it in Tokyo", "what time is it in Tokyo"),
    ("Okay loo me, translate that into Spanish", "translate that into Spanish"),
    ("Halloumi, what did Sam say about the budget?", "what did Sam say about the budget?"),
    ("Hey Lummy what's the weather", "what's the weather"),
    ("Hey Lumi's ready? what time is it", "ready? what time is it"),
    ("What do you think about that, Lumy?", "What do you think about that?"),
])
def test_lumi_mishearings(text, request_):
    a = AddressDetector("Lumi").detect(text)
    assert a.addressed, text
    assert a.request == request_


@pytest.mark.parametrize("text", [
    "Lemme check that and get back to you.",
    "It's a gloomy day in London.",
    "Gloomy forecasts for the quarter?",
    "Luminous paint is on the list.",
    "The lumen output is too low.",
    "Lou, me and Sam will handle it.",
    "Halloumi is great on the grill.",
    "Let me check the numbers.",
    "Lucy, can you share the deck?",
    "Louie will present next.",
    "We hit the limit yesterday?",
])
def test_lumi_no_false_positives(text):
    assert not AddressDetector("Lumi").detect(text).addressed, text


def test_mishearings_only_for_the_default_name():
    assert not AddressDetector("Ada").detect("Hey Loomi, what's up?").addressed

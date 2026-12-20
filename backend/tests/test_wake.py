import pytest

from app.agent.wake import AddressDetector, looks_like_question, parse_chat_command


@pytest.mark.parametrize("text,addressed,request_", [
    ("Hey Nova, what's the weather in Chennai?", True, "what's the weather in Chennai?"),
    ("nova what is the GDP of India", True, "what is the GDP of India"),
    ("OK Nova. Summarize the meeting.", True, "Summarize the meeting."),
    ("Hey Nova", True, ""),
    ("So, Nova, can you look up the release date?", True, "can you look up the release date?"),
    ("What do you think about that, Nova?", True, "What do you think about that?"),
    ("Hey nover, who won the match?", True, "who won the match?"),  # misheard name
    ("I asked Nova yesterday about it.", False, ""),
    ("Nova is a nice name for a product.", False, ""),
    ("Nova can you check the docs", True, "can you check the docs"),
    ("Nova is it raining in Delhi?", True, "is it raining in Delhi?"),
    ("Let's move to the next item.", False, ""),
    ("", False, ""),
])
def test_address_detection(text, addressed, request_):
    a = AddressDetector("Nova").detect(text)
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
    ("/recap", "summary", ""),
    ("/tr es hello there", "translate", "es hello there"),
    ("@Nova what's 2+2?", "ask", "what's 2+2?"),
    ("Nova: search for SearXNG docs", "ask", "search for SearXNG docs"),
    ("/help", "help", ""),
])
def test_chat_commands(text, cmd, arg):
    c = parse_chat_command(text, "Nova")
    assert c is not None and c.command == cmd and c.argument == arg


def test_plain_chat_is_not_a_command():
    assert parse_chat_command("thanks everyone", "Nova") is None
    assert parse_chat_command("/unknown thing", "Nova") is None

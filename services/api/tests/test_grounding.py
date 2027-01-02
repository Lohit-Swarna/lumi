"""Citations, "My take:" and the grounded flag."""
from app.agent.agent import MeetingAgent
from app.agent.specialists import IntentAgent, is_grounded, normalize_citations, split_sentences
from app.llm.fake import FakeLLM
from app.search.reader import PageReader
from app.search.searxng import SearxngClient

from .conftest import page_transport, searx_transport


def test_normalize_citations_drops_invented_markers():
    assert normalize_citations("Paris is the capital [1]. It has 2 million people [7].", 2) == \
        "Paris is the capital [1]. It has 2 million people."
    assert normalize_citations("Fact [1, 2]. Other [2;3].", 2) == "Fact [1][2]. Other [2]."
    assert normalize_citations("No sources here [1].", 0) == "No sources here."


def test_grounded_requires_citation_on_every_factual_sentence():
    assert is_grounded("Paris is the capital of France [1]. My take: it's worth a visit.", 1)
    assert is_grounded("Paris is the capital of France. [1]", 1)  # marker after the full stop
    assert not is_grounded("Paris is the capital of France [1]. It has many museums.", 1)
    assert not is_grounded("Paris is the capital of France.", 0)
    assert not is_grounded("My take: nobody knows for sure.", 2)
    assert split_sentences("A b c [1].\n[2] D e f.") == ["A b c [1].", "[2] D e f."]


def make_agent(handler):
    return MeetingAgent(FakeLLM(handler), SearxngClient("http://s", transport=searx_transport()),
                        PageReader(transport=page_transport(), allow_private=True), name="Lumi")


async def test_answer_prompt_asks_for_citations_and_my_take():
    seen = {}

    def handler(messages):
        system = messages[0]["content"]
        if "### task: route" in system:
            return '{"action": "search", "query": "capital of France"}'
        seen["system"] = system
        return "Paris is the capital of France [1]. Its population is 2.1 million [9]. My take: lovely city."
    ans = await make_agent(handler).answer("What is the capital of France, and should we visit?")
    assert "[1]" in seen["system"] and "My take:" in seen["system"]
    assert "[9]" not in ans.text and ans.text.endswith("My take: lovely city.")
    assert not ans.grounded  # the population sentence lost its invalid citation
    assert [s["index"] for s in ans.sources] == [1]


async def test_grounded_answer():
    def handler(messages):
        if "### task: route" in messages[0]["content"]:
            return '{"action": "search", "query": "capital of France"}'
        return "Paris is the capital of France [1]. France is in Western Europe [2]. My take: easy one."
    ans = await make_agent(handler).answer("What is the capital of France? What do you think of it?")
    assert ans.grounded and [s["index"] for s in ans.sources] == [1, 2]
    assert "My take" in ans.spoken and "[1]" not in ans.spoken


async def test_my_take_only_when_asked():
    def handler(messages):
        if "### task: route" in messages[0]["content"]:
            return '{"action": "search", "query": "capital of France"}'
        return "Paris is the capital of France [1]. My take: a lovely city."
    ans = await make_agent(handler).answer("What is the capital of France?")
    assert ans.text == "Paris is the capital of France [1]." and ans.grounded
    ans = await make_agent(handler).answer("Should we hold the offsite in Paris?")
    assert ans.text.endswith("My take: a lovely city.")


async def test_answer_without_search_is_not_grounded():
    ans = await make_agent(None).answer("thanks, that's great")
    assert not ans.used_search and not ans.grounded


def test_question_types():
    qt = IntentAgent.question_type
    assert qt("can you summarize the meeting so far") == "summarize"
    assert qt("translate that into German") == "translate"
    assert qt("what did Priya say about the budget?") == "meeting"
    assert qt("what is the latest Python release") == "research"
    assert qt("tell me a joke") == "chat"


def test_intent_dedupes_and_ignores_fragments():
    now = [0.0]
    intent = IntentAgent("Lumi", followup_window_s=8, duplicate_window_s=30, clock=lambda: now[0])
    assert intent.on_utterance("Hey Lumi, what's the weather in Paris?").action == "answer"
    assert not intent.is_duplicate("what's the weather in Paris?")
    now[0] = 10
    assert intent.is_duplicate("What's the weather in Paris")
    now[0] = 45
    assert not intent.is_duplicate("what's the weather in Paris?")
    assert intent.on_utterance("Hey Lumi").action == "ack"
    assert intent.on_utterance("um").action == "ignore"  # fragment: keeps waiting for the question
    assert intent.on_utterance("what time is it in Tokyo").action == "answer"
    assert intent.on_utterance("Lumi is a nice name").action == "ignore"


async def test_transcript_echo_is_cut():
    from app.agent.specialists import cut_transcript_echo
    said = "Sam is updating the Figma file by Tuesday.\nAlex: I'll write the migration doc.\nJordan: ok"
    assert cut_transcript_echo(said, ["Alex", "Jordan", "Sam"]) == "Sam is updating the Figma file by Tuesday."
    assert cut_transcript_echo("Alex: hi", ["Alex"]) == "Alex: hi"  # nothing before it: keep
    assert cut_transcript_echo("Ratio 2:1 is fine.", ["Alex"]) == "Ratio 2:1 is fine."

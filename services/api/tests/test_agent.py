import json

from app.agent.agent import MeetingAgent, _lang_code
from app.agent.memory import MeetingMemory
from app.llm.fake import FakeLLM
from app.search.reader import PageReader
from app.search.searxng import SearxngClient

from .conftest import page_transport, searx_transport


def make_agent(llm=None, search=True):
    return MeetingAgent(llm or FakeLLM(),
                        SearxngClient("http://s", transport=searx_transport()) if search else None,
                        PageReader(transport=page_transport(), allow_private=True), name="Nova")


async def test_search_answer_cites_sources_and_reads_pages():
    agent = make_agent()
    ans = await agent.answer("What is the capital of France?")
    assert ans.used_search and ans.action == "search"
    assert "[1]" in ans.text and "[1]" not in ans.spoken
    assert ans.sources and ans.sources[0]["url"] == "https://example.org/paris"
    assert "Sources:" in ans.chat_text() and "https://example.org/paris" in ans.chat_text()
    # the answer prompt contained the page text fetched by the reader, not just the snippet
    answer_prompt = agent.llm.calls[-1][-1]["content"]
    assert "2.1 million residents" in answer_prompt


async def test_small_talk_does_not_search():
    agent = make_agent()
    ans = await agent.answer("thanks, that's great")
    assert not ans.used_search and ans.sources == []


async def test_router_falls_back_to_heuristics_on_bad_json():
    def handler(messages):
        if "### task: route" in messages[0]["content"]:
            return "I think you should search!"
        return "Fine."
    agent = make_agent(FakeLLM(handler))
    route = await agent.route("what is the latest Ollama version")
    assert route.action == "search"
    route = await agent.route("tell me a joke")
    assert route.action == "answer"


async def test_search_failure_still_answers():
    agent = MeetingAgent(FakeLLM(), SearxngClient("http://down.invalid", timeout=0.5), None, name="Nova")
    ans = await agent.answer("what is the latest news today?")
    assert ans.text and ans.error and not ans.used_search


async def test_llm_down_gives_polite_message():
    def boom(messages):
        from app.llm.base import LLMError
        raise LLMError("down")
    agent = make_agent(FakeLLM(boom))
    ans = await agent.answer("what is the capital of France?")
    assert "isn't reachable" in ans.text and ans.error


async def test_translate_and_recap_routes():
    agent = make_agent()
    agent.memory.add("Priya", "We will ship on Friday.")
    agent.memory.add("Sam", "Nova, translate that into Spanish")
    ans = await agent.answer("translate that into Spanish")
    assert ans.action == "translate" and ans.text.startswith("[es]") and "Friday" in ans.text
    recap = await agent.answer("can you summarize the meeting so far?")
    assert recap.action == "summarize" and agent.memory.notes


async def test_final_summary_shape_and_map_reduce():
    agent = make_agent()
    agent.context_chars = 200
    long = "\n".join(f"Speaker {i}: point number {i} about the roadmap" for i in range(40))
    s = await agent.summarize_meeting(long)
    assert set(s) == {"title", "overview", "key_points", "decisions", "action_items", "open_questions", "topics"}
    tasks = [c[0]["content"] for c in agent.llm.calls]
    assert sum("### task: rolling_summary" in t for t in tasks) >= 2  # chunk notes first
    empty = await agent.summarize_meeting("")
    assert empty["title"] == "Empty meeting"


async def test_summary_normalizes_odd_model_output():
    def handler(messages):
        return json.dumps({"title": "Sync", "key_points": "one point", "action_items": ["Send deck", {"owner": "Ana", "task": "Book room"}]})
    agent = make_agent(FakeLLM(handler))
    s = await agent.summarize_meeting("A: hi")
    assert s["key_points"] == ["one point"]
    assert s["action_items"][0] == {"owner": "", "task": "Send deck", "due": ""}
    assert s["action_items"][1]["owner"] == "Ana"


def test_memory_context_budget():
    m = MeetingMemory(max_chars=300)
    for i in range(100):
        m.add("A", f"line {i} " + "x" * 20)
    ctx = m.context(1200)
    assert "line 99" in ctx and "line 0 " not in ctx
    m.notes = "earlier notes"
    m.add_qa("q?", "a.")
    assert "earlier notes" in m.context() and "Q: q?" in m.context()


def test_language_codes():
    assert _lang_code("Spanish") == "es" and _lang_code("hi") == "hi" and _lang_code("") == ""

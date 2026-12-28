"""Semantic meeting memory with a fake embedder: JSON store (numpy) and pgvector (real PostgreSQL)."""
import httpx
import pytest

from app.agent.activity import ActivityLog
from app.agent.agent import MeetingAgent
from app.agent.memory import MeetingMemory
from app.agent.semantic import (Chunker, FakeEmbedder, JsonVectorStore, OllamaEmbedder, PgVectorStore,
                                SemanticMemory, build_store)
from app.db import Database
from app.llm.fake import FakeLLM

TOPICS = [
    "Priya: the marketing budget for the spring campaign is forty thousand euros",
    "Sam: we agreed to hire two backend engineers before March",
    "Alex: the database migration to PostgreSQL is scheduled for next weekend",
    "Priya: customers keep asking for an offline mode in the mobile app",
]


def lines(n=12):
    for i in range(n):
        yield TOPICS[i % len(TOPICS)] + f" (point {i})"


def test_chunker_rolling_with_overlap():
    c = Chunker(400, 100)
    chunks = []
    for i, line in enumerate(lines(20)):
        chunks += c.add(line, offset_s=float(i))
    assert len(chunks) >= 3
    assert all(300 <= len(t) <= 650 for t, _ in chunks)
    tail_words = chunks[0][0][-60:].split()[-3:]
    assert " ".join(tail_words) in chunks[1][0]  # overlap carried into the next chunk
    assert chunks[1][1] > chunks[0][1]
    assert c.flush() is not None


async def _exercise(db: Database, store_cls) -> None:
    db.create_meeting(id="m1", url="https://meet.google.com/abc-defg-hij", platform="google_meet", bot_name="Lumi")
    log = ActivityLog(db, None, "m1")
    store = store_cls(db)
    mem = SemanticMemory("m1", FakeEmbedder(), store, activity=log, chunk_chars=120, overlap=30)
    for i, line in enumerate(lines(12)):
        await mem.add_line("x", line, float(i))
    await mem.flush()
    assert mem.stored >= 4 and len(db.memory_chunks("m1")) == mem.stored
    hits = await mem.search("when is the PostgreSQL database migration?", k=2)
    assert hits and "migration" in hits[0].text and hits[0].score > 0.2
    hits = await mem.search("how much is the marketing budget", k=1)
    assert "budget" in hits[0].text
    assert any(a["agent"] == "memory" and a["action"] == "recall" for a in log.recent)

    # across meetings ("Ask your meetings"): passages carry their meeting; a filter limits the meetings
    db.create_meeting(id="m2", url="https://meet.google.com/abc-defg-hij", platform="google_meet", bot_name="Lumi")
    other = SemanticMemory("m2", FakeEmbedder(), store, chunk_chars=60, overlap=10)
    await other.add_line("y", "The office move to Lisbon happens in September with the whole design team.", 3.0)
    await other.flush()
    (vec,) = await FakeEmbedder().embed(["office move to Lisbon"])
    hits = store.search_many(vec, "fake-embed", k=3)
    assert hits[0].meeting_id == "m2" and "Lisbon" in hits[0].text and hits[0].offset_s == 3.0
    assert {h.meeting_id for h in hits} <= {"m1", "m2"}
    assert all(h.meeting_id == "m1" for h in store.search_many(vec, "fake-embed", k=3, meeting_ids=["m1"]))
    assert store.search_many(vec, "fake-embed", k=3, meeting_ids=[]) == []
    assert store.search_many(vec, "other-model", k=3) == []


async def test_json_store(tmp_path):
    db = Database(f"sqlite:///{tmp_path / 'm.db'}")
    assert isinstance(build_store(db), JsonVectorStore)
    await _exercise(db, JsonVectorStore)


async def test_pgvector_store(pg_url):
    db = Database(pg_url)
    if not db.enable_pgvector():
        pytest.skip("pgvector extension not installed")
    assert isinstance(build_store(db), PgVectorStore)
    await _exercise(db, PgVectorStore)
    from sqlalchemy import text
    with db.engine.connect() as c:
        n = c.execute(text("SELECT count(*) FROM memory_chunks WHERE embedding_vec IS NOT NULL")).scalar()
    # every passage of both meetings (m1, and m2 from the cross-meeting part) has its vector
    assert n == len(db.memory_chunks("m1")) + len(db.memory_chunks("m2"))
    db.engine.dispose()


async def test_degrades_when_embedder_is_down(tmp_path):
    db = Database(f"sqlite:///{tmp_path / 'm.db'}")
    emb = FakeEmbedder()
    emb.fail = True
    log = ActivityLog(db, None, "m1")
    mem = SemanticMemory("m1", emb, JsonVectorStore(db), activity=log, chunk_chars=60, overlap=10)
    for line in lines(6):
        await mem.add_line("x", line)
    assert mem.stored == 0 and not mem.available
    skipped = [a for a in log.recent if a["status"] == "skipped"]
    assert len(skipped) == 1 and "unavailable" in skipped[0]["detail"]  # logged once, not per line
    assert await mem.search("budget") == []


async def test_ollama_embedder_calls_api_embed():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        import json
        body = json.loads(req.content)
        seen.append((req.url.path, body))
        return httpx.Response(200, json={"embeddings": [[0.1, 0.2, 0.3] for _ in body["input"]]})
    emb = OllamaEmbedder("http://ollama", "nomic-embed-text", transport=httpx.MockTransport(handler))
    vecs = await emb.embed(["a", "b"])
    assert len(vecs) == 2 and seen[0][0] == "/api/embed" and seen[0][1]["model"] == "nomic-embed-text"
    await emb.aclose()


async def test_ollama_embedder_missing_model_is_an_error():
    from app.agent.semantic import EmbeddingError
    emb = OllamaEmbedder("http://ollama", "nomic-embed-text",
                         transport=httpx.MockTransport(lambda r: httpx.Response(404, json={"error": "model not found"})))
    with pytest.raises(EmbeddingError):
        await emb.embed(["a"])


async def test_meeting_questions_recall_older_passages(tmp_path):
    db = Database(f"sqlite:///{tmp_path / 'm.db'}")
    db.create_meeting(id="m1", url="u", platform="google_meet", bot_name="Lumi")
    mem = SemanticMemory("m1", FakeEmbedder(), JsonVectorStore(db), chunk_chars=150, overlap=30)
    memory = MeetingMemory(400)
    await mem.add_line("Alex", "the database migration to PostgreSQL is scheduled for next weekend, Saturday 9am")
    memory.add("Alex", "the database migration to PostgreSQL is scheduled for next weekend, Saturday 9am")
    for i in range(40):  # push it out of the recent window
        line = f"we talked about item {i} of the roadmap in some detail"
        memory.add("Sam", line)
        await mem.add_line("Sam", line)
    llm = FakeLLM()
    agent = MeetingAgent(llm, None, None, memory=memory, semantic=mem, context_chars=1200)
    await agent.answer("when did we say the database migration is happening?")
    prompt = llm.calls[-1][-1]["content"]
    assert "Relevant earlier passages" in prompt and "Saturday 9am" in prompt

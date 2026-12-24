"""Semantic meeting memory: transcript chunks embedded with a local Ollama embedding model.

Vectors are stored in the ``memory_chunks`` table. On PostgreSQL with pgvector, ranking happens in
SQL with cosine distance; everywhere else vectors are kept as JSON and ranked with numpy. When the
embedding model is unavailable everything degrades to "no semantic memory" (logged as skipped).
"""
from __future__ import annotations

import hashlib
import logging
import re
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

import httpx
import numpy as np
from sqlalchemy import bindparam
from sqlalchemy import text as sql

log = logging.getLogger(__name__)


class EmbeddingError(RuntimeError):
    pass


class Embedder(ABC):
    name = "embedder"
    model = ""

    @abstractmethod
    async def embed(self, texts: list[str]) -> list[list[float]]: ...

    async def health(self) -> dict[str, Any]:
        return {"ok": True, "model": self.model}

    async def aclose(self) -> None:
        return None


class OllamaEmbedder(Embedder):
    """Calls Ollama's ``/api/embed`` (default model ``nomic-embed-text``, Apache-2.0)."""

    name = "ollama"

    def __init__(self, base_url: str, model: str = "nomic-embed-text", *, timeout: float = 30.0,
                 transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self._client = httpx.AsyncClient(base_url=self.base_url, timeout=timeout, transport=transport)

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        try:
            r = await self._client.post("/api/embed", json={"model": self.model, "input": texts, "keep_alive": "30m"})
            r.raise_for_status()
            data = r.json()
        except httpx.HTTPStatusError as e:
            raise EmbeddingError(f"Ollama returned {e.response.status_code} for embedding model '{self.model}'") from e
        except (httpx.HTTPError, ValueError) as e:
            raise EmbeddingError(f"cannot reach Ollama for embeddings: {type(e).__name__}") from e
        vectors = data.get("embeddings")
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise EmbeddingError("unexpected embedding response")
        return [[float(x) for x in v] for v in vectors]

    async def health(self) -> dict[str, Any]:
        try:
            r = await self._client.get("/api/tags", timeout=5)
            r.raise_for_status()
            names = [m.get("name", "") for m in r.json().get("models", [])]
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "model": self.model, "error": type(e).__name__}
        have = any(n == self.model or n.split(":")[0] == self.model or n == f"{self.model}:latest" for n in names)
        return {"ok": have, "model": self.model,
                **({} if have else {"error": f"embedding model '{self.model}' not pulled; run: ollama pull {self.model}"})}

    async def aclose(self) -> None:
        await self._client.aclose()


class OpenAICompatEmbedder(Embedder):
    """Calls an OpenAI-compatible ``/v1/embeddings`` (the bundled llama-server in ``--embeddings`` mode,
    serving nomic-embed-text v1.5, Apache-2.0)."""

    name = "openai-compatible"

    def __init__(self, base_url, model: str = "nomic-embed-text", *, timeout: float = 60.0,  # noqa: ANN001
                 transport: httpx.AsyncBaseTransport | None = None, api_key: str = "", name: str | None = None,
                 health_fn=None):  # noqa: ANN001
        self._base = base_url  # a URL, or an async callable returning one (the llama.cpp runtime)
        self.model = model
        self._health_fn = health_fn
        if name:
            self.name = name
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        # the local runtime listens on loopback: never send that through a proxy from the environment
        self._client = httpx.AsyncClient(timeout=timeout, transport=transport, headers=headers,
                                         trust_env=isinstance(base_url, str))

    async def _url(self) -> str:
        base = (self._base if isinstance(self._base, str) else await self._base()).rstrip("/")
        return (base if base.endswith("/v1") else base + "/v1") + "/embeddings"

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        try:
            url = await self._url()
            r = await self._client.post(url, json={"model": self.model, "input": texts})
            r.raise_for_status()
            data = r.json()
        except httpx.HTTPStatusError as e:
            raise EmbeddingError(f"the embedding model returned {e.response.status_code}") from e
        except (httpx.HTTPError, ValueError) as e:
            raise EmbeddingError(f"cannot reach the embedding model: {type(e).__name__}") from e
        except Exception as e:  # noqa: BLE001 - e.g. the runtime could not start (model not downloaded)
            raise EmbeddingError(str(e)[:200]) from e
        items = data.get("data") if isinstance(data, dict) else None
        if not isinstance(items, list) or len(items) != len(texts):
            raise EmbeddingError("unexpected embedding response")
        items = sorted(items, key=lambda d: d.get("index", 0)) if all(isinstance(d, dict) for d in items) else items
        try:
            return [[float(x) for x in d["embedding"]] for d in items]
        except (KeyError, TypeError, ValueError) as e:
            raise EmbeddingError("unexpected embedding response") from e

    async def health(self) -> dict[str, Any]:
        if self._health_fn is not None:
            return self._health_fn()
        return {"ok": True, "model": self.model}

    async def aclose(self) -> None:
        await self._client.aclose()


class FakeEmbedder(Embedder):
    """Deterministic hashed bag-of-words vectors: lets tests and model-free demos exercise semantic memory."""

    name = "fake"

    def __init__(self, dim: int = 256, model: str = "fake-embed"):
        self.dim = dim
        self.model = model
        self.calls = 0
        self.fail = False

    def _vec(self, text: str) -> list[float]:
        v = np.zeros(self.dim, dtype=np.float64)
        words = [w for w in re.findall(r"\w+", text.lower()) if len(w) > 2]
        for w in words:
            stem = w[:6]
            h = int(hashlib.md5(stem.encode()).hexdigest(), 16)
            v[h % self.dim] += 1.0 if (h >> 20) & 1 else -1.0
        n = np.linalg.norm(v)
        return (v / n if n else v).tolist()

    async def embed(self, texts: list[str]) -> list[list[float]]:
        self.calls += 1
        if self.fail:
            raise EmbeddingError("fake embedder switched off")
        return [self._vec(t) for t in texts]

    async def health(self) -> dict[str, Any]:
        return {"ok": not self.fail, "model": f"{self.model} (hashed bag-of-words; demo/test mode)"}


class NullEmbedder(Embedder):
    name = "none"
    model = ""

    async def embed(self, texts: list[str]) -> list[list[float]]:
        raise EmbeddingError("semantic memory is disabled")

    async def health(self) -> dict[str, Any]:
        return {"ok": False, "model": "", "error": "disabled"}


def build_embedder(settings, model: str | None = None, runtime=None) -> Embedder:  # noqa: ANN001
    backend = settings.embedding_backend or (settings.llm_backend if settings.llm_backend in
                                             ("fake", "llamacpp", "openai") else "ollama")
    if backend == "ollama":
        return OllamaEmbedder(settings.ollama_url, model or settings.embedding_model)
    if backend == "llamacpp" and runtime is not None:
        def health() -> dict[str, Any]:
            h = runtime.embed.health()
            m = runtime.embed.model()
            ok = runtime.binary() is not None and m is not None and m.is_file() and h["state"] not in ("failed",)
            return {"ok": ok, "model": h["model"] or "nomic-embed-text", "runtime": h["state"],
                    **({} if ok else {"error": h.get("error") or "the embedding model is not downloaded yet"})}
        return OpenAICompatEmbedder(runtime.embed_url, "nomic-embed-text", name="llamacpp", health_fn=health)
    if backend == "openai" and settings.openai_base_url:
        return OpenAICompatEmbedder(settings.openai_base_url, model or settings.embedding_model,
                                    api_key=settings.openai_api_key)
    if backend == "fake":
        return FakeEmbedder()
    return NullEmbedder()


# --------------------------------------------------------------------------- stores
@dataclass
class Passage:
    text: str
    score: float
    offset_s: float = 0.0
    id: int = 0
    meeting_id: str = ""


def vector_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{x:.7g}" for x in vec) + "]"


class VectorStore(ABC):
    name = "store"

    def __init__(self, db):  # noqa: ANN001
        self.db = db

    def add(self, meeting_id: str, text: str, vector: list[float], model: str, offset_s: float = 0.0) -> int:
        from ..db import MemoryChunk
        with self.db.session() as s:
            row = MemoryChunk(meeting_id=meeting_id, text=text, model=model, dim=len(vector), embedding=vector,
                              offset_s=offset_s)
            s.add(row)
            s.flush()
            self._after_insert(s, row.id, vector)
            return int(row.id)

    def _after_insert(self, session, row_id: int, vector: list[float]) -> None:  # noqa: ANN001
        return None

    @abstractmethod
    def search(self, meeting_id: str, vector: list[float], model: str, k: int = 3) -> list[Passage]: ...

    @abstractmethod
    def search_many(self, vector: list[float], model: str, k: int = 8,
                    meeting_ids: list[str] | None = None) -> list[Passage]:
        """Across meetings (all of them when ``meeting_ids`` is None): "Ask your meetings"."""


class JsonVectorStore(VectorStore):
    """Vectors as JSON, cosine similarity in numpy. Fine for the size of one meeting."""

    name = "json"

    def search(self, meeting_id: str, vector: list[float], model: str, k: int = 3) -> list[Passage]:
        rows = [r for r in self.db.memory_chunks(meeting_id) if r.model == model and r.dim == len(vector) and r.embedding]
        if not rows:
            return []
        m = np.asarray([r.embedding for r in rows], dtype=np.float64)
        q = np.asarray(vector, dtype=np.float64)
        denom = np.linalg.norm(m, axis=1) * (np.linalg.norm(q) or 1.0)
        sims = (m @ q) / np.where(denom == 0, 1.0, denom)
        order = np.argsort(-sims)[:k]
        return [Passage(rows[i].text, float(sims[i]), rows[i].offset_s, rows[i].id) for i in order]

    def search_many(self, vector: list[float], model: str, k: int = 8,
                    meeting_ids: list[str] | None = None) -> list[Passage]:
        if meeting_ids is not None and not meeting_ids:
            return []
        rows = [r for r in self.db.memory_chunks_for(meeting_ids, model, len(vector)) if r.embedding]
        if not rows:
            return []
        m = np.asarray([r.embedding for r in rows], dtype=np.float64)
        q = np.asarray(vector, dtype=np.float64)
        denom = np.linalg.norm(m, axis=1) * (np.linalg.norm(q) or 1.0)
        sims = (m @ q) / np.where(denom == 0, 1.0, denom)
        order = np.argsort(-sims)[:k]
        return [Passage(rows[i].text, float(sims[i]), rows[i].offset_s, rows[i].id, rows[i].meeting_id) for i in order]


class PgVectorStore(VectorStore):
    """PostgreSQL + pgvector: the ``embedding_vec vector`` column and the ``<=>`` cosine distance operator."""

    name = "pgvector"

    def _after_insert(self, session, row_id: int, vector: list[float]) -> None:  # noqa: ANN001
        session.execute(sql("UPDATE memory_chunks SET embedding_vec = CAST(:v AS vector) WHERE id = :id"),
                        {"v": vector_literal(vector), "id": row_id})

    def search(self, meeting_id: str, vector: list[float], model: str, k: int = 3) -> list[Passage]:
        q = sql("SELECT id, text, offset_s, 1 - (embedding_vec <=> CAST(:v AS vector)) AS sim FROM memory_chunks "
                "WHERE meeting_id = :m AND model = :model AND dim = :dim AND embedding_vec IS NOT NULL "
                "ORDER BY embedding_vec <=> CAST(:v AS vector) LIMIT :k")
        with self.db.session() as s:
            rows = s.execute(q, {"v": vector_literal(vector), "m": meeting_id, "model": model, "dim": len(vector),
                                 "k": k}).all()
        return [Passage(r.text, float(r.sim), float(r.offset_s or 0.0), int(r.id)) for r in rows]

    def search_many(self, vector: list[float], model: str, k: int = 8,
                    meeting_ids: list[str] | None = None) -> list[Passage]:
        if meeting_ids is not None and not meeting_ids:
            return []
        where = "model = :model AND dim = :dim AND embedding_vec IS NOT NULL"
        params: dict[str, Any] = {"v": vector_literal(vector), "model": model, "dim": len(vector), "k": k}
        q = sql(f"SELECT id, meeting_id, text, offset_s, 1 - (embedding_vec <=> CAST(:v AS vector)) AS sim "
                f"FROM memory_chunks WHERE {where}{' AND meeting_id IN :ids' if meeting_ids is not None else ''} "
                "ORDER BY embedding_vec <=> CAST(:v AS vector) LIMIT :k")
        if meeting_ids is not None:
            q = q.bindparams(bindparam("ids", expanding=True))
            params["ids"] = list(meeting_ids)
        with self.db.session() as s:
            rows = s.execute(q, params).all()
        return [Passage(r.text, float(r.sim), float(r.offset_s or 0.0), int(r.id), str(r.meeting_id)) for r in rows]


def build_store(db) -> VectorStore:  # noqa: ANN001
    if db.dialect == "postgresql" and (db.pgvector or db.enable_pgvector()):
        return PgVectorStore(db)
    return JsonVectorStore(db)


# --------------------------------------------------------------------------- chunking + memory
class Chunker:
    """Rolling chunks of about ``size`` characters with ``overlap`` characters carried over."""

    def __init__(self, size: int = 400, overlap: int = 100):
        self.size = max(50, size)
        self.overlap = max(0, min(overlap, self.size // 2))
        self.buffer = ""
        self.start_offset = 0.0

    def add(self, line: str, offset_s: float = 0.0) -> list[tuple[str, float]]:
        line = line.strip()
        if not line:
            return []
        if not self.buffer:
            self.start_offset = offset_s
        self.buffer = f"{self.buffer}\n{line}" if self.buffer else line
        out: list[tuple[str, float]] = []
        while len(self.buffer) >= self.size:
            if len(self.buffer) <= self.size * 1.5:
                cut = len(self.buffer)
            else:  # a very long line: cut at a word boundary
                cut = self.buffer.rfind(" ", 0, self.size)
                if cut < self.size * 0.6:
                    cut = self.size
            out.append((self.buffer[:cut].strip(), self.start_offset))
            tail = max(0, cut - self.overlap)
            sp = self.buffer.find(" ", tail, cut)
            if sp != -1 and self.overlap:
                tail = sp + 1
            self.buffer = self.buffer[tail:].strip()
            self.start_offset = offset_s
        return out

    def flush(self, min_chars: int = 40) -> tuple[str, float] | None:
        text, self.buffer = self.buffer.strip(), ""
        return (text, self.start_offset) if len(text) >= min_chars else None


class SemanticMemory:
    def __init__(self, meeting_id: str, embedder: Embedder, store: VectorStore, *, activity=None,  # noqa: ANN001
                 chunk_chars: int = 400, overlap: int = 100, retry_after_s: float = 60.0):
        self.meeting_id = meeting_id
        self.embedder = embedder
        self.store = store
        self.activity = activity
        self.chunker = Chunker(chunk_chars, overlap)
        self.retry_after_s = retry_after_s
        self._down_until = 0.0
        self.stored = 0

    def _record(self, action: str, detail: str, ms: int = 0, status: str = "ok") -> None:
        if self.activity is not None:
            self.activity.record("memory", action, detail, ms, status)

    @property
    def available(self) -> bool:
        return time.monotonic() >= self._down_until and not isinstance(self.embedder, NullEmbedder)

    def _mark_down(self, err: Exception) -> None:
        first = time.monotonic() >= self._down_until
        self._down_until = time.monotonic() + self.retry_after_s
        if first:
            self._record("embed", f"embedding model unavailable ({err}); semantic memory paused", status="skipped")

    async def add_line(self, speaker: str, text: str, offset_s: float = 0.0) -> int:
        chunks = self.chunker.add(f"{speaker}: {text}", offset_s)
        return await self._store(chunks)

    async def flush(self) -> int:
        last = self.chunker.flush()
        return await self._store([last] if last else [])

    async def _store(self, chunks: list[tuple[str, float]]) -> int:
        if not chunks:
            return 0
        if not self.available:
            return 0
        t0 = time.perf_counter()
        try:
            vectors = await self.embedder.embed([c for c, _ in chunks])
        except EmbeddingError as e:
            self._mark_down(e)
            return 0
        for (chunk, offset), vec in zip(chunks, vectors, strict=True):
            self.store.add(self.meeting_id, chunk, vec, self.embedder.model, offset)
        self.stored += len(chunks)
        self._record("embed", f"stored {len(chunks)} passage(s) in {self.store.name} memory",
                     int((time.perf_counter() - t0) * 1000))
        return len(chunks)

    async def search(self, query: str, k: int = 3) -> list[Passage]:
        if not self.available:
            self._record("recall", "embedding model unavailable", status="skipped")
            return []
        t0 = time.perf_counter()
        try:
            (vec,) = await self.embedder.embed([query])
        except EmbeddingError as e:
            self._mark_down(e)
            return []
        passages = self.store.search(self.meeting_id, vec, self.embedder.model, k)
        self._record("recall", f"{len(passages)} relevant passage(s)", int((time.perf_counter() - t0) * 1000))
        return passages

    def reset(self) -> None:
        self.chunker = Chunker(self.chunker.size, self.chunker.overlap)

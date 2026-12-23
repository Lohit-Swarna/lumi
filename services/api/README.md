# MeetMind AI — backend (`services/api`)

FastAPI service that runs the meeting assistant: meeting bots (Playwright, Google Meet / Teams),
the extension stream (Mode A, the user's own browser), voice activity detection (Silero or energy),
speech-to-text (faster-whisper), text-to-speech (Piper / espeak-ng), web research (SearXNG +
page reader), the specialist agents, semantic meeting memory and the REST/WebSocket API used by
the dashboard, the Chrome extension and the desktop app.

Endpoint reference: [`docs/architecture/api.md`](../../docs/architecture/api.md). The contract
shared with the other apps: [`docs/architecture/interfaces.md`](../../docs/architecture/interfaces.md).

## Run it

```bash
cd services/api
python -m venv .venv && . .venv/bin/activate
pip install -e ".[stt,dev]"        # faster-whisper also ships the Silero VAD model
playwright install chromium        # or set MA_BROWSER_EXECUTABLE to a system Chromium
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Needs a local [Ollama](https://ollama.com) (`ollama pull qwen3:4b` and `ollama pull nomic-embed-text`)
and a [SearXNG](https://docs.searxng.org) instance with the JSON format enabled. Without models you
can try everything with `MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake`.

The database schema is created and upgraded automatically at start-up (Alembic, `app/migrations`).
A 1.0 database (created before Alembic) is detected and upgraded in place. For manual work:
`MA_DATABASE_URL=... alembic -c alembic.ini upgrade head`.

## Tests

```bash
MA_BROWSER_EXECUTABLE=/path/to/chromium python -m pytest -q
```

Some tests use real local services when they are available and skip otherwise:

| What | Needs | Override |
|---|---|---|
| PostgreSQL run of the main API flow, pgvector store | PostgreSQL on localhost:5432 (user/password `postgres`), `pgvector` extension for the vector test | `MA_TEST_PG_URL` (an admin URL; a throwaway database is created and dropped) |
| Redis search cache | `redis-server` on localhost:6379 (uses db 15, flushed) | `MA_TEST_REDIS_URL` |
| Silero VAD and the extension end-to-end test on real speech | `espeak-ng` and `faster-whisper` + `onnxruntime` | |
| JS page rendering, bot end-to-end tests | Chromium | `MA_BROWSER_EXECUTABLE` |

## Configuration

Every setting is an environment variable with the `MA_` prefix (or a line in `.env`). Settings
marked *runtime* have a counterpart in `GET/PUT /api/settings`: the environment gives the default,
changes made in the dashboard are stored in the database and win from then on.

### Added in 1.1

| Variable | Default | Meaning |
|---|---|---|
| `MA_DATABASE_URL` | SQLite in `MA_DATA_DIR` | `postgresql://user:pass@host/db` uses the pure-Python **pg8000** driver; pgvector is used automatically when the extension can be enabled |
| `MA_REDIS_URL` | empty | Shared search cache in Redis (`redis://host:6379/0`); empty = in-process TTL/LRU cache |
| `MA_ADMIN_PASSWORD` | empty | Enables `POST /api/auth/login` (7-day signed session tokens) and makes auth required |
| `MA_SECRET_KEY` | generated | HMAC key for session tokens. When empty, a random key is generated once into `MA_DATA_DIR/secret.key` (mode 0600) |
| `MA_SESSION_TTL_S` | `604800` | Session token lifetime |
| `MA_LOGIN_MAX_ATTEMPTS` / `MA_LOGIN_WINDOW_S` | `5` / `300` | Failed logins allowed per client address per window (then HTTP 429) |
| `MA_CORS_ORIGINS` | localhost:8000/5173, Tauri origins | JSON list of allowed origins (`'["*"]'` restores the old behaviour) |
| `MA_CORS_ORIGIN_REGEX` | `chrome-extension://[a-p]{32}` | Extra origins by regex (Chrome extensions) |
| `MA_LOG_FORMAT` | `text` | `json` for one JSON object per line. Tokens in URLs, bearer headers and configured secrets are always redacted |
| `MA_LOG_LEVEL` | `INFO` | |
| `MA_RESPONSE_POLICY` | `auto` | *runtime* `auto` / `suggest` / `silent` for new meetings |
| `MA_DUPLICATE_WINDOW_S` | `30` | The same question is not answered twice within this window |
| `MA_MIN_QUESTION_CHARS` | `6` | Shorter fragments after a wake word are ignored |
| `MA_EMBEDDING_BACKEND` | follows `MA_LLM_BACKEND` | `ollama`, `fake` (hashed bag-of-words, demos/tests) or `none` |
| `MA_EMBEDDING_MODEL` | `nomic-embed-text` | *runtime* Ollama embedding model for semantic memory |
| `MA_MEMORY_CHUNK_CHARS` / `MA_MEMORY_CHUNK_OVERLAP` / `MA_MEMORY_TOP_K` | `400` / `100` / `3` | Semantic memory chunking and recall |
| `MA_VAD_ENGINE` | `silero` if faster-whisper is installed, else `energy` | *runtime* |
| `MA_VAD_SPEECH_PROB` | `0.5` | Silero speech probability threshold |
| `MA_SAFE_SEARCH` | `1` | *runtime* SearXNG safesearch (0-2) |
| `MA_SEARCH_CACHE_TTL_S` / `MA_SEARCH_CACHE_SIZE` | `3600` / `256` | *runtime* TTL; size of the in-process cache |
| `MA_RENDER_JS` | `false` | Render pages whose static HTML has fewer than `MA_RENDER_MIN_CHARS` (400) characters with headless Chromium (`MA_BROWSER_EXECUTABLE`); every request the page makes goes through the SSRF guard |
| `MA_PIPER_VOICES_DIR` | folder of `MA_PIPER_VOICE` | Where `GET /api/models` looks for Piper voices; the runtime `piper_voice` is a file name in this folder |
| `MA_RETENTION_DAYS` | `0` | *runtime* Delete meetings older than this many days (0 = never). Checked at start-up and every `MA_RETENTION_CHECK_S` (3600) |
| `MA_REQUIRE_CONSENT` | `true` | *runtime* Stored and served to the clients, which show the consent UI (the bot always announces itself as an AI assistant) |
| `MA_MAX_EXTENSION_SESSIONS` | `20` | Concurrent extension sessions (they don't count against `MA_MAX_CONCURRENT_BOTS`) |
| `MA_EXTENSION_IDLE_TIMEOUT_S` | `600` | An extension session ends after this long without any message |
| `MA_EXTENSION_MAX_FRAME_BYTES` | `1000000` | Larger binary frames close the stream with code 1009 |

The other variables (`MA_OLLAMA_URL`, `MA_OLLAMA_MODEL`, `MA_WHISPER_MODEL`, `MA_PIPER_VOICE`,
`MA_API_TOKEN`, ...) are unchanged; see `app/config.py`.

## Architecture in one page

```
audio (bot browser or extension WS) ─► listening (VAD) ─► transcription (STT) ─► transcript
                                                                    │
                       memory (embeddings ─► memory_chunks) ◄───────┤
                                                                    ▼
                                         intent (addressed? type? duplicate?)
                                                                    │
coordinator (route: search / answer / summarize / translate) ◄──────┘
   ├─► research (cache ─► SearXNG ─► dedupe/rank ─► read pages ─► re-rank ─► searches table)
   ├─► context  (notes + recent transcript + recalled passages for meeting questions)
   ├─► answer   (LLM with [n] citations and "My take:", grounding check)
   ├─► translation, summary (rolling notes, final minutes)
   └─► voice    (TTS) ─► response policy: auto (post) / suggest (wait for approval) / silent
```

Every step writes an `activity` row and publishes an `activity` event (the dashboard's agent monitor).

* `app/agent/` — coordinator (`agent.py`), specialists, activity log, semantic memory, wake-word detection
* `app/search/` — SearXNG client, ranking, cache, research pipeline, page reader/renderer
* `app/speech/` — audio helpers, VAD (Silero + energy), STT, TTS
* `app/meetings/` — Meet/Teams bots, the extension bridge, mock meetings
* `app/services/` — sessions, manager, container, retention
* `app/api/` — REST + WebSocket routes
* `app/migrations/` — Alembic

## Privacy

Audio, transcripts and embeddings never leave your machine: speech recognition, the LLM and
the embedding model run locally (Ollama), and there is no telemetry. Only search queries go to
your SearXNG instance (which forwards them to the search engines you configured there), and the
pages of search results are fetched to read them. The search cache (memory or your Redis) holds
search results and page text keyed by a hash of the query.

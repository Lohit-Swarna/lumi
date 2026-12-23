# Lumi — backend (`services/api`)

FastAPI service that runs Lumi, the meeting companion: meeting bots (Playwright, Google Meet / Teams),
the extension stream (Mode A, the user's own browser) and the desktop app's local listening sessions,
voice activity detection (Silero or energy), speech-to-text (faster-whisper), text-to-speech (Piper /
espeak-ng), the language model (a bundled llama.cpp `llama-server` in the desktop app, Ollama on
servers), web research (built-in DuckDuckGo + Wikipedia search, or SearXNG, + page reader), the
specialist agents, semantic meeting memory, the companion's join policy and calendar watcher, the
first-run model downloads and the REST/WebSocket API used by the dashboard, the Chrome extension
and the desktop app.

Endpoint reference: [`docs/architecture/api.md`](../../docs/architecture/api.md). The contract
shared with the other apps: [`docs/architecture/interfaces.md`](../../docs/architecture/interfaces.md).
The desktop runtime (llama.cpp, model downloads, mirrors, licences):
[`docs/architecture/runtime.md`](../../docs/architecture/runtime.md).

## Run it

```bash
cd services/api
python -m venv .venv && . .venv/bin/activate
pip install -e ".[stt,dev]"        # faster-whisper also ships the Silero VAD model
playwright install chromium        # or set MA_BROWSER_EXECUTABLE to a system Chromium
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

As a server it needs a local [Ollama](https://ollama.com) (`ollama pull qwen3:4b` and
`ollama pull nomic-embed-text`) and a [SearXNG](https://docs.searxng.org) instance with the JSON
format enabled (or `MA_SEARCH_BACKEND=builtin`). Without models you can try everything with
`MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake`.

Like the desktop app runs it (no Ollama, no SearXNG; models downloaded through the API):

```bash
../../apps/desktop/scripts/fetch-llama-server.sh    # llama.cpp b13000 -> apps/desktop/src-tauri/binaries/
B=$PWD/../../apps/desktop/src-tauri/binaries
MA_DESKTOP=1 MA_DATA_DIR=./data-desktop \
MA_LLAMA_SERVER_BINARY=$B/llama-server-x86_64-unknown-linux-gnu MA_LLAMA_LIB_DIR=$B/llama-libs-x86_64-unknown-linux-gnu \
  uvicorn app.main:app --port 8000
curl -X POST localhost:8000/api/setup/install -H 'content-type: application/json' -d '{"profile": "light"}'
curl localhost:8000/api/setup/status
```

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
| The real llama.cpp `llama-server` with a tiny random-weight model (`tests/test_llamacpp_real.py`) | a `llama-server` binary and a `ggml-vocab-*.gguf` from the llama.cpp repository (the test builds the model with the `gguf` package) | `MA_TEST_LLAMA_SERVER`, `MA_TEST_LLAMA_LIB_DIR`, `MA_TEST_LLAMA_VOCAB` or `MA_TEST_LLAMA_MODEL` (see the test's docstring) |
| PostgreSQL run of the main API flow, pgvector store | PostgreSQL on localhost:5432 (user/password `postgres`), `pgvector` extension for the vector test | `MA_TEST_PG_URL` (an admin URL; a throwaway database is created and dropped) |
| Redis search cache | `redis-server` on localhost:6379 (uses db 15, flushed) | `MA_TEST_REDIS_URL` |
| Silero VAD and the extension end-to-end test on real speech | `espeak-ng` and `faster-whisper` + `onnxruntime` | |
| JS page rendering, bot end-to-end tests | Chromium | `MA_BROWSER_EXECUTABLE` |

## Configuration

Every setting is an environment variable with the `MA_` prefix (or a line in `.env`). Settings
marked *runtime* have a counterpart in `GET/PUT /api/settings`: the environment gives the default,
changes made in the dashboard are stored in the database and win from then on.

### Added in 2.0 (Lumi desktop)

| Variable | Default | Meaning |
|---|---|---|
| `MA_DESKTOP` | `false` | Desktop sidecar mode: data in the per-user folder, `llamacpp`, `builtin` search, Silero VAD, no Redis (see runtime.md) |
| `MA_LLM_BACKEND` | `llamacpp` (desktop) / `ollama` | also `openai` (`MA_OPENAI_BASE_URL`, `MA_OPENAI_MODEL`, `MA_OPENAI_API_KEY`) and `fake` |
| `MA_LLAMA_SERVER_BINARY` | `llama-server` on PATH | The llama.cpp server (the desktop app's sidecar) |
| `MA_LLAMA_LIB_DIR` | empty | Folder of llama.cpp's shared libraries when they are not next to the binary |
| `MA_LLAMA_MODEL_PATH` / `MA_LLAMA_EMBEDDING_MODEL_PATH` | the downloaded files | GGUF files to use instead of the setup's downloads |
| `MA_LLAMA_CTX_SIZE` | `8192` | Context size of the chat server |
| `MA_LLAMA_THREADS` / `MA_LLAMA_GPU_LAYERS` | `0` / `-1` | `-t` / `-ngl` for llama-server (0 / -1 = its defaults) |
| `MA_LLAMA_EXTRA_ARGS` | empty | More llama-server arguments (shell-style) |
| `MA_LLAMA_START_TIMEOUT_S` / `MA_LLAMA_MAX_RESTARTS` | `180` / `5` | Load timeout; crashes in a row before giving up |
| `MA_MODEL_PROFILE` | remembered, else by RAM | `standard` or `light` |
| `MA_MODEL_MIRROR` | empty | Replaces `https://huggingface.co` in the model manifest (corporate mirrors) |
| `MA_DOWNLOAD_CONCURRENCY` | `2` | Files downloaded at once |
| `MA_SEARCH_BACKEND` | `builtin` (desktop) / `searxng` | `builtin` = DuckDuckGo HTML + Wikipedia API, no key; `none` disables web search |
| `MA_SEARCH_MIN_INTERVAL_S` | `1.0` | Built-in search: at most one request per source per interval |
| `MA_PIPER_BINARY` | `piper` | The Piper executable (the desktop app's sidecar); missing Piper or voice falls back to espeak-ng |
| `MA_PIPER_VOICE` | the downloaded voice (desktop) | Piper voice `.onnx` |
| `MA_CALENDAR_REFRESH_S` / `MA_CALENDAR_CHECK_S` / `MA_CALENDAR_LEAD_S` | `600` / `60` / `180` | Calendar fetch period, check period, how early a meeting is reported |
| `MA_DETECTION_DEDUPE_S` | `600` | Reports of the same meeting within this window are one detection |

Renamed defaults: `MA_DEFAULT_BOT_NAME` is `Lumi` (wake phrases "hey lumi", "ok lumi", "lumi", plus
common mis-transcriptions such as "loomi", "lumy", "lou me"), `MA_APP_NAME` is `Lumi`,
`MA_USER_AGENT` is `Lumi/1.0 (+open-source meeting companion)`. Runtime settings gained the
`companion` section (join policy).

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
* `app/llm/` — Ollama, the llama.cpp runtime supervisor (`llamacpp.py`), the OpenAI-compatible client, the fake LLM
* `app/search/` — built-in search (DuckDuckGo + Wikipedia), SearXNG client, ranking, cache, research pipeline, page reader/renderer
* `app/speech/` — audio helpers, VAD (Silero + energy), STT, TTS
* `app/meetings/` — Meet/Teams bots, the extension bridge (also used by local desktop sessions), mock meetings
* `app/companion/` — join policy, detections, calendar (ICS) watcher
* `app/setup/` — model manifest (`models.json`) and the resumable, verified downloader
* `app/services/` — sessions, manager, container, retention
* `app/api/` — REST + WebSocket routes
* `app/migrations/` — Alembic

## Privacy

Audio, transcripts and embeddings never leave your machine: speech recognition, the LLM and
the embedding model run locally (llama.cpp or Ollama), and there is no telemetry. Only search
queries leave the machine: to DuckDuckGo and Wikipedia (built-in search) or to your SearXNG
instance, and the pages of search results are fetched to read them. Model files are downloaded
once from Hugging Face (or `MA_MODEL_MIRROR`); calendar links are fetched only from the URLs you
configure and are never logged. The search cache (memory or your Redis) holds search results and
page text keyed by a hash of the query.

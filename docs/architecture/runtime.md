# Lumi desktop runtime

How the backend (`services/api`) runs inside the one-download desktop app: no Docker, Python, Ollama
or scripts on the user's machine. The contract is in [`interfaces.md`](interfaces.md) ("v2: Lumi
desktop companion"); endpoint details are in [`api.md`](api.md). This page is technical
documentation: the product's UI and website never name these components (see
`packages/ui/brand.md`), only the About / licenses screen does.

## Desktop mode (`MA_DESKTOP=1`)

The desktop app starts the backend as a sidecar with `MA_DESKTOP=1`. That changes the defaults
(every one can still be overridden by its own variable):

| Setting | Server default | Desktop default |
|---|---|---|
| `MA_DATA_DIR` | `./data` | the per-user data folder: `~/Library/Application Support/Lumi` (macOS), `%LOCALAPPDATA%\Lumi` (Windows), `$XDG_DATA_HOME/lumi` or `~/.local/share/lumi` (Linux). The desktop app should pass it explicitly. |
| `MA_DATABASE_URL` | SQLite in the data folder | same (SQLite, `assistant.db`) |
| `MA_LLM_BACKEND` | `ollama` | `llamacpp` (bundled `llama-server`) |
| embeddings | follow the LLM backend | `llamacpp` (a second `llama-server` in `--embeddings` mode) |
| `MA_SEARCH_BACKEND` | `searxng` | `builtin` (DuckDuckGo HTML + Wikipedia API) |
| `MA_VAD_ENGINE` | Silero when faster-whisper is installed | `silero` (bundled with faster-whisper) |
| `MA_REDIS_URL` | empty | empty (in-process cache) |
| `MA_PIPER_VOICE` | `/models/piper/en_US-ljspeech-medium.onnx` | `<data>/models/voice/en_US-ljspeech-medium.onnx` |
| speech model | `MA_WHISPER_MODEL` (downloaded by faster-whisper) | the downloaded folder `<data>/models/whisper/<small|base>`; faster-whisper never downloads by itself |

Start-up never waits for a model: the API answers at once, `GET /api/health` reports what is
missing (`setup.ready`, `setup.missing`, `runtime.chat.state`), and the local model starts in the
background as soon as it is present.

## Local language model (llama.cpp)

`MA_LLM_BACKEND=llamacpp` uses `app/llm/llamacpp.py`:

* **Binary**: `MA_LLAMA_SERVER_BINARY` (the desktop app points it at its bundled sidecar), else
  `llama-server` on `PATH`. `MA_LLAMA_LIB_DIR` names the folder of llama.cpp's shared libraries when
  they are not next to the binary: the server then runs with that folder as its working directory
  (ggml loads its CPU/GPU backend libraries from the executable's folder or the working directory)
  and with the folder added to `LD_LIBRARY_PATH` / `DYLD_FALLBACK_LIBRARY_PATH` / `PATH`.
* **Chat server**: `llama-server -m <gguf> --host 127.0.0.1 --port <free port> -c <MA_LLAMA_CTX_SIZE=8192> --jinja -np 1`
  (+ `-t MA_LLAMA_THREADS`, `-ngl MA_LLAMA_GPU_LAYERS` when set, + `MA_LLAMA_EXTRA_ARGS`).
* **Embedding server**: a second instance, `--embeddings --pooling mean -c 2048 -b 2048 -ub 2048 -np 1`
  with the nomic-embed-text GGUF (llama-server serves `/v1/embeddings` only in embeddings mode, and
  non-causal embedding models need the whole input in one batch).
* **Lifecycle**: started on first use (or by the start-up warm-up when the model is present);
  ready when `GET /health` answers 200 (503 while loading, up to `MA_LLAMA_START_TIMEOUT_S` = 180 s);
  restarted after a crash with exponential backoff (1, 2, 4 ... 30 s) up to `MA_LLAMA_MAX_RESTARTS`
  (5) crashes in a row (the count resets after a healthy minute; after giving up, the next request
  retries at most every 30 s); restarted when the model file changes (another profile, a new
  download); terminated (then killed after 10 s) when the backend stops. On Linux the server also
  gets `PR_SET_PDEATHSIG`, so it dies with the backend. Logs: `<data>/logs/llama-server-{chat,embedding}.log`.
* **Client** (`app/llm/openai_compat.py`): `/v1/chat/completions` (also streaming, SSE), JSON mode
  with `response_format: {"type": "json_object"}` (if the server cannot build the grammar it answers
  400 once and later JSON requests go without it; the prompts ask for JSON anyway), Qwen3's thinking
  is switched off per request with `chat_template_kwargs: {"enable_thinking": false}` and any
  `<think>...</think>` block is removed, also when split across stream chunks. Loopback requests
  never go through a proxy from the environment.
* `MA_LLM_BACKEND=openai` + `MA_OPENAI_BASE_URL` (+ `MA_OPENAI_MODEL`, `MA_OPENAI_API_KEY`) uses the
  same client against any other OpenAI-compatible server. `ollama` is unchanged.

Pinned build: llama.cpp **b13000** (`apps/desktop/scripts/fetch-llama-server.sh` / `.ps1`).
The pinned SHA-256 values in the scripts were recorded from the GitHub release assets when the pin
was made (the release page does not publish checksums for every asset).

| Target triple | Release asset | Acceleration |
|---|---|---|
| `x86_64-unknown-linux-gnu` | `llama-b13000-bin-ubuntu-x64.tar.gz` | CPU (runtime-selected AVX2/AVX-512 variants) |
| `aarch64-apple-darwin` | `llama-b13000-bin-macos-arm64.tar.gz` | Metal |
| `x86_64-apple-darwin` | `llama-b13000-bin-macos-x64.tar.gz` | CPU + Accelerate (BLAS); no Metal in this build |
| `x86_64-pc-windows-msvc` | `llama-b13000-bin-win-cpu-x64.zip`, or `--variant vulkan`: `llama-b13000-bin-win-vulkan-x64.zip` | CPU / Vulkan |

The scripts write `src-tauri/binaries/llama-server-<triple>[.exe]` (the Tauri `externalBin`
sidecar) and `src-tauri/binaries/llama-libs-<triple>/` (its shared libraries and LICENSE). The
desktop app bundles the library folder as a resource and passes `MA_LLAMA_LIB_DIR`; on macOS the
script also adds `@executable_path/../Resources/llama-libs` to the sidecar's rpath (the dylibs use
`@rpath`). Alternative that needs no library path at all: bundle the whole extracted release folder
as a resource and point `MA_LLAMA_SERVER_BINARY` at the `llama-server` inside it.

## First-run setup (model downloads)

`app/setup/manager.py`, manifest `app/setup/models.json`, API `GET /api/setup/status`,
`POST /api/setup/install`, `POST /api/setup/cancel`, `GET /api/setup/about`.

* **Components**: `llm`, `embedding`, `whisper`, `voice` are downloaded; `vad` (Silero, shipped
  inside faster-whisper) and `runtime` (the bundled llama-server) are only checked. `required` marks
  the ones the current configuration needs; `ready` is true when all of those are `ready`.
* **Profiles**: `standard` (Qwen3 4B Q4_K_M, Whisper small) and `light` (Qwen3 1.7B, Whisper base).
  Chosen by `MA_MODEL_PROFILE`, else the last `install` choice (`<data>/models/setup.json`), else by
  memory size (under 12 GB: `light`). In desktop mode an install also sets the runtime
  `models.whisper_model` to the profile's model. If the profile's language model is missing but the
  other one is downloaded, the runtime uses that one.
* **Files** go to `<data>/models/<dir>/<file>` (`llm/`, `embedding/`, `whisper/small/`,
  `whisper/base/`, `voice/`); the runtime, speech recognition and the voice find them there without
  any configuration.
* **Downloads**: streamed to `<file>.part`; after an interruption (also after a restart of the app)
  they resume with `Range: bytes=<n>-` (a server that ignores the range answers 200 and the
  download starts over; a 416 means the part is already complete). Then the size is checked
  (against the manifest when `size_exact`, else against `Content-Length`) and the SHA-256 (against
  the manifest, else against the hash recorded on the first download in `<data>/models/lock.json`);
  then the file is renamed into place atomically. Network errors and 5xx/429 answers are retried 3
  times (resuming); 404/401/403 and checksum or size mismatches fail with a clear message, and a
  damaged part is deleted. At most `MA_DOWNLOAD_CONCURRENCY` (2) files download at once. Before
  starting, the free disk space must cover what is left plus 256 MB. `cancel` stops everything,
  keeps the `.part` files (the next install resumes) and reports the components as `missing`.
* **Events** on `/api/ws` (`meeting_id: ""`): `setup_progress` (the component object) at most about
  four times per second per component plus every status change (`queued`, `downloading`,
  `verifying`, `ready`, `error`), and `setup_done` `{"ready"}` (`{"ready", "cancelled": true}` after
  a cancel).
* **Mirrors**: `MA_MODEL_MIRROR=https://mirror.example.com` replaces `https://huggingface.co` in every
  manifest URL (`<base>/<repo>/resolve/<revision>/<path>`), for corporate mirrors and proxies that
  copy Hugging Face's layout. Normal HTTPS proxy variables (`HTTPS_PROXY`, `NO_PROXY`) are honoured.

### Model manifest

| Component (UI name) | Profile | File(s) | Approx. size | Source | Licence |
|---|---|---|---|---|---|
| Language model | standard | `Qwen3-4B-Q4_K_M.gguf` | 2.5 GB | `Qwen/Qwen3-4B-GGUF` | Apache-2.0 |
| Language model | light | `Qwen3-1.7B-Q8_0.gguf` | 1.8 GB | `Qwen/Qwen3-1.7B-GGUF` | Apache-2.0 |
| Meeting memory | both | `nomic-embed-text-v1.5.Q8_0.gguf` | 146 MB | `nomic-ai/nomic-embed-text-v1.5-GGUF` | Apache-2.0 |
| Speech recognition | standard | `model.bin`, `config.json`, `tokenizer.json`, `vocabulary.txt` | 487 MB | `Systran/faster-whisper-small` | MIT |
| Speech recognition | light | same four files | 148 MB | `Systran/faster-whisper-base` | MIT |
| Voice | both | `en_US-ljspeech-medium.onnx`, `.onnx.json`, `MODEL_CARD` | 63 MB | `rhasspy/piper-voices` @ `v1.0.0` | MIT (voices repo); LJ Speech data: public domain |
| Speech detection | both | bundled `silero_vad_v6.onnx` | - | faster-whisper package | MIT |
| AI engine | both | bundled `llama-server` b13000 | 25-40 MB | ggml-org/llama.cpp | MIT |

Notes:
* The light profile uses **Q8_0** for Qwen3 1.7B: to our knowledge the official Qwen repository
  publishes only Q8_0 for that size (a Q4_K_M, about 1.1 GB, exists only in third-party
  conversions). Change `models.json` if a Q4_K_M from the official repository is wanted.
* Hugging Face could not be reached when the manifest was written, so **sizes are approximate**
  (`size_exact: false`) and **no SHA-256 is pinned** (`sha256: null`); downloads are checked against
  `Content-Length`, and the hash of the first download is recorded and enforced afterwards
  (trust on first use). Pin `size`/`sha256` (and a commit instead of `main`) once they have been
  verified from a trusted machine; the downloader then enforces them.

## Text-to-speech in the desktop app

Piper is run as a separate program: `MA_PIPER_BINARY` points at it (the desktop app should bundle
the Piper executable as a sidecar, with its `espeak-ng-data` folder and the onnxruntime/espeak
libraries of the Piper release next to it). When the Piper binary or the voice file is missing,
`PiperTTS` falls back to `espeak-ng` (if installed) and `/api/health` shows `tts.fallback`. Voices
are the downloaded `<data>/models/voice/*.onnx`.

## Built-in web search

`MA_SEARCH_BACKEND=builtin` (`app/search/builtin.py`): every question queries DuckDuckGo's HTML
endpoint (`POST https://html.duckduckgo.com/html/`, `kp` = safe search, `kl` = region from the
language; ads and DuckDuckGo's own links are dropped, redirect links unwrapped) and the Wikipedia REST
search API (`https://<lang>.wikipedia.org/w/rest.php/v1/search/page`) concurrently. Requests carry
the `Lumi/1.0` user agent, each source gets at most one request per `MA_SEARCH_MIN_INTERVAL_S`
(1 s), and the research pipeline's cache (in memory or Redis, `search.cache_ttl_s`) answers repeated
questions. Results are merged into the same `SearchResult` objects SearXNG produces, so ranking, page
reading, citations and the search history are unchanged. A bot check, HTTP 202/403/429 or a network
block makes that source sit out for five minutes; the other one still answers; only when both fail
is the search reported as unavailable (the answer then says so instead of citing). `searxng` stays
available with `MA_SEARCH_BACKEND=searxng` and `MA_SEARXNG_URL`.

## Desktop companion (backend side)

* `settings.companion` (runtime settings) holds the join policy; `app/companion/policy.py`
  evaluates it: a snooze pauses everything, then the per-app override, then `join_policy`
  (`calendar` = join meetings found in the calendars, ask for the rest).
* `app/companion/service.py` keeps detections (memory + `detections` table, migration 0003, pruned
  after 7 days). The same meeting (same link, compared by meeting code; else same app and title)
  reported again within 10 minutes of its last report returns the existing detection. `ask`
  detections expire after `ask_timeout_s`.
* `respond` with `join` + `listen_local` creates a meeting with `mode: "local"` that uses the
  extension stream protocol at `/api/extension/sessions/{id}/stream` (the desktop app sends system
  audio + microphone as 16 kHz PCM). Nothing is ever posted into the call by a local session: its
  policy is `suggest` (or `silent` for quiet joins), voice and chat replies off.
  `participant_bot` starts the Meet/Teams bot (needs the link). With `join_mode: participant_bot`
  and a `join`/`quiet` decision for a Meet/Teams link, the backend starts the bot by itself.
* `app/companion/calendar.py` fetches the `calendar_ics_urls` every 10 minutes (ETag /
  If-Modified-Since, 5 MB limit), expands recurring events (RRULE, EXDATE, moved occurrences) and every
  minute reports events with a meeting link that start within 3 minutes or are running
  (`source: "calendar"`). The links are secrets: they are never logged or returned by the API.

## Licences of everything the app downloads or bundles

| Component | Licence |
|---|---|
| llama.cpp `llama-server` and ggml libraries | MIT |
| Qwen3 4B / 1.7B GGUF weights | Apache-2.0 |
| nomic-embed-text v1.5 GGUF weights | Apache-2.0 |
| faster-whisper (code) and the Systran CTranslate2 conversions of OpenAI Whisper (weights) | MIT |
| Silero VAD (bundled in faster-whisper) | MIT |
| Piper voices `rhasspy/piper-voices` (en_US-ljspeech-medium) | MIT; LJ Speech dataset public domain |
| Piper (if bundled by the desktop app) | MIT (piper1-gpl, the newer fork, is GPL-3.0: bundle the MIT `rhasspy/piper` release) |
| Python packages added for v2: `icalendar` | BSD-2-Clause |
| `python-dateutil` (already required by icalendar) | Apache-2.0 / BSD-3-Clause |
| `tzdata` (required by icalendar) | Apache-2.0 |
| `gguf` (tests only) | MIT |

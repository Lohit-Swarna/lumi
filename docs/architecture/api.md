# MeetMind AI backend API reference

Base URL `http://localhost:8000`. JSON uses snake_case; times are ISO 8601 UTC. This document
implements [`interfaces.md`](interfaces.md) (the contract); the
[deviations and additions](#deviations-and-additions) are listed at the end.

## Auth

| | |
|---|---|
| No `MA_API_TOKEN` and no `MA_ADMIN_PASSWORD` | Everything is open (local use). |
| `MA_API_TOKEN` set | Every `/api/*` call needs `Authorization: Bearer <token>` (or `?token=`). WebSockets and downloads use `?token=`. |
| `MA_ADMIN_PASSWORD` set | `POST /api/auth/login` issues a session token (HMAC-SHA256 signed, 7 days). It is accepted wherever the API token is. Changing the password or `MA_SECRET_KEY` invalidates all session tokens. |

Failures: `401` (REST, with `WWW-Authenticate: Bearer`), WebSocket close code `4401`.

### `GET /api/auth/status` (no auth)
`{"auth_required": bool, "password_login": bool}`

### `POST /api/auth/login` (no auth)
Body `{"password": str (1-512)}` -> `{"token": "mm1....", "expires_at": "..."}`.
`404` when password login is disabled, `401` wrong password, `429` (with `Retry-After`) after
`MA_LOGIN_MAX_ATTEMPTS` (5) failures from one client address within `MA_LOGIN_WINDOW_S` (300 s).

### CORS
Allowed origins: `MA_CORS_ORIGINS` (default: `http://localhost:8000`, `http://127.0.0.1:8000`,
`http://localhost:5173`, `http://127.0.0.1:5173`, `tauri://localhost`, `http(s)://tauri.localhost`)
plus `MA_CORS_ORIGIN_REGEX` (default `chrome-extension://[a-p]{32}`).

## Objects

Meeting, Summary, Segment, Interaction, Search record, Activity and Settings are exactly as in the
contract. Notes:

* `Source` (in `interaction.sources[]` and `search.results[]`):
  `{"index", "title", "url", "domain", "snippet", "score": 0..1, "engine"}`. `index` is the `[n]`
  used in the answer.
* `interaction.grounded` is true when web sources were used and every factual sentence (every
  sentence that doesn't start with "My take:", ignoring sentences under three words) carries a valid
  `[n]`. Markers that don't map to a retrieved source are removed from the answer before it is stored.
* Interactions with `status: "suggested"` or `"dismissed"` were never posted in the meeting.

## REST endpoints

All below need auth when it is enabled.

### System

| Method | Path | Returns |
|---|---|---|
| GET | `/api/health` | `{"ok", "llm", "search", "stt", "tts", "db": {"ok", "dialect", "pgvector"}, "vad": {"engine", "configured", "ok"}, "embedding": {"backend", "ok", "model", "store": "json\|pgvector"}, "cache": {"backend": "memory\|redis"}, "redis"?: {"ok"}, "bots": {"active", "limit"}, "extension_sessions": {"active", "limit"}, "version"}` (`redis` only when `MA_REDIS_URL` is set) |
| GET | `/api/config` | `{"app_name", "default_bot_name", "model", "whisper_model", "auth", "response_policy", "version"}` |

### Meetings (existing, still working)

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/meetings` | | `[Meeting]`, newest first |
| POST | `/api/meetings` | `{"url", "platform"?, "bot_name"?, "title"?, "language"?, "translate_to"?, "voice_replies"?, "chat_replies"?, "post_translations"?, "response_policy"?}` | 201 Meeting (`mode: "bot"`). Omitted fields come from the runtime settings. 422 bad link, 429 too many bots |
| GET | `/api/meetings/detect` | `?url=` | `{"url", "platform"}` |
| POST | `/api/meetings/test` | `?platform=meet\|teams` | 201 Meeting in the bundled mock meeting |
| GET | `/api/meetings/{id}` | | `{"meeting", "segments", "interactions", "notes", "live", "diagnostics"}`; `diagnostics` adds `mode`, `policy`, `vad_engine`, `semantic_memory` |
| DELETE | `/api/meetings/{id}` | | `{"deleted": true}` (also its searches, activity and memory). 409 while live |
| POST | `/api/meetings/{id}/stop` | | `{"stopping": true}` (bot and extension sessions) |
| POST | `/api/meetings/{id}/ask` | `{"question", "broadcast": false}` | `{"answer", "sources", "used_search", "latency_ms", "grounded", "interaction_id", "status"}`. `broadcast: true` from the dashboard counts as an approval (posted even with policy `suggest`, never with `silent`). Finished meetings are answered from the stored transcript and semantic memory |
| POST | `/api/meetings/{id}/simulate` | `{"say", "chat", "sender"}` | mock meetings only |
| POST | `/api/meetings/{id}/summary` | | Summary (regenerated) |
| GET | `/api/meetings/{id}/export` | `?format=md\|txt\|srt\|json` | file |

### New meeting endpoints

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/meetings/{id}/interactions/{iid}/approve` | `{"chat": true, "voice": false}` (optional) | Interaction (`status: "approved"`); sends the chat text (with numbered sources) and/or speech into the meeting. 404 unknown, 409 not live / not `suggested` / policy `silent` |
| POST | `/api/meetings/{id}/interactions/{iid}/dismiss` | | Interaction (`status: "dismissed"`). 404, 409 not `suggested` |
| DELETE | `/api/meetings/{id}/memory` | | `{"deleted": true}`: rolling notes and semantic memory removed (live sessions too); transcript and Q&A stay |

### Extension sessions

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/extension/sessions` | `{"meeting_url", "title"?, "bot_name"?, "language"?, "translate_to"?, "response_policy"? = "suggest", "voice_replies"? = false, "chat_replies"? = true}` | 201 Meeting (`mode: "extension"`, `status: "in_meeting"`). 422 for links that are not Google Meet / Teams, 429 over `MA_MAX_EXTENSION_SESSIONS` |
| WS | `/api/extension/sessions/{id}/stream?token=` | see below | events |

Stop a session with the `stop` message, `POST /api/meetings/{id}/stop`, or by sending nothing for
`MA_EXTENSION_IDLE_TIMEOUT_S` (600 s).

### Settings

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/settings` | | Settings |
| PUT | `/api/settings` | partial Settings, deep-merged | Settings. 422 with `{"detail": [{"loc", "msg", "type"}]}` on invalid values or unknown keys; nothing is stored then |

Validation: `bot_name` 1-60 chars; `response_policy` auto/suggest/silent; model names
`[\w.:/@+-]`; `piper_voice` is a voice file name in the voices directory (no paths);
`vad_engine` silero/energy; `vad_threshold_db` -90..0; `vad_silence_ms` 100..5000; language codes
like `en`, `pt-BR` or empty; `retention_days` 0..36500; `results` 1..20; `pages_to_read` 0..10;
`cache_ttl_s` 0..604800 (0 disables the cache); `safe_search` 0..2.

Effects: new meetings take `assistant.*` and `language.*` as defaults; new sessions use the
`audio.*` VAD settings and `search.*`; search requests read `search.*` at request time;
`models.llm_model` and `models.embedding_model` switch the Ollama models for the next request;
`models.whisper_model`/`whisper_device` load a new speech model for new sessions; `models.tts_backend`
and `piper_voice` switch text-to-speech; `privacy.retention_days` is applied by the hourly
retention job (and at start-up).

### Models

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/models` | | `{"llm": {"current", "available": [{"name", "size", "modified_at"}], "error"?}, "embedding": {"current"}, "whisper": {"current", "device", "options": [...]}, "tts": {"current", "backend", "voices": [...]}, "pulls": [model_pull state]}` |
| POST | `/api/models/pull` | `{"name"}` (`[\w.:/@+-]`, ≤200) | 202 `{"started": true}`, or `{"started": false, "detail": "already in progress"}` for a pull of the same name that is still running. Progress: `model_pull` events `{"name", "status", "completed", "total", "error"?}` on `/api/ws` (`meeting_id: ""`), at most every 0.5 s plus every status change; the last one has `status: "success"` or `"error"` |

### History, stats, data

| Method | Path | Query | Returns |
|---|---|---|---|
| GET | `/api/searches` | `meeting_id?`, `limit=50` (1-500) | `[Search record]`, newest first; playground searches have `meeting_id: null` |
| GET | `/api/sources` | `meeting_id?`, `limit=100` (1-1000) | `[{"url", "title", "domain", "times_cited", "last_cited_at", "meetings": [id]}]` from answered/approved interactions, most cited first |
| GET | `/api/activity` | `meeting_id?`, `limit=100` (1-1000) | `[Activity]`, newest first |
| GET | `/api/stats` | | `{"meetings_total", "meetings_live", "minutes_transcribed", "questions_answered", "searches", "avg_answer_latency_ms", "last_7_days": [{"date", "meetings", "questions"}]}` (`questions_answered` counts answered + approved) |
| DELETE | `/api/data` | `confirm=true` | `{"deleted_meetings": n}`: all meetings, transcripts, interactions, searches, activity, semantic memory and the search cache. Runtime settings are kept. 400 without `confirm=true`, 409 while meetings are live |

### Playground (no meeting)

`POST /api/assistant/ask` (`{"question", "force_search", "language"}` -> adds `grounded`),
`/api/assistant/translate`, `/api/assistant/speak`, `/api/assistant/transcribe`: unchanged.
Searches and activity from the playground are recorded with `meeting_id: null`.

## WebSockets

### `/api/ws?meeting=<id|*>&token=`
Every message: `{"type", "meeting_id", "data"}`. Types: `status`, `segment`, `segment_update`,
`thinking`, `progress`, `interaction`, `suggestion`, `notes`, `summary`, `activity`, `speaking`,
`error`, `model_pull`, `ping` (sent after 25 s without other events). `meeting=*` also receives
global events (`model_pull`, playground `activity`), which carry `meeting_id: ""`.

* `suggestion` is published once when a suggested interaction is created; approve/dismiss publish
  `interaction` with the new status.
* `activity` data is an Activity row (`agent` is one of coordinator, listening, transcription,
  context, intent, research, answer, translation, voice, memory, summary).

### `/api/extension/sessions/{id}/stream?token=`

Close codes: `4401` bad token, `4404` no live extension session with that id, `4410` the session is
ending, `1009` binary frame larger than `MA_EXTENSION_MAX_FRAME_BYTES` (1 MB), `1000` after the
session ended (the final `status` and `summary` events are delivered first).

The first message is a `status` event with the Meeting. Then every bus event of the meeting is
forwarded, plus the commands below.

Client -> server:

| Message | Fields | Effect |
|---|---|---|
| binary | PCM s16le mono 16 kHz, any length ≤ 1 MB | VAD -> STT -> transcript (odd trailing byte ignored) |
| `{"type": "chat", "sender", "text"}` | sender ≤120, text 1-8000 | chat line (ignored when it is text the server or extension just posted) |
| `{"type": "participants", "names": [...]}` | ≤500 names | `meeting.participants` (trimmed, de-duplicated) + `status` event |
| `{"type": "ask", "question", "broadcast"?: false}` | question 1-2000 | private answer (`channel: "extension"`); with `broadcast: true` it follows the policy (posted with `auto`, `suggestion` with `suggest`, private with `silent`) |
| `{"type": "chat_sent", "text"}` | | the extension posted `text` (not re-processed when read back) |
| `{"type": "approve", "interaction_id", "chat"?: true, "voice"?: false}` | | as the REST approve |
| `{"type": "dismiss", "interaction_id"}` | | as the REST dismiss |
| `{"type": "stop"}` | | ends the session (summary, `status: ended`) |
| `{"type": "ping"}` | | replied with `{"type": "ping", "data": {"reply": true}}`; keeps the session alive |

Invalid JSON, unknown types and invalid fields are answered with an `error` event; the socket
stays open. Text frames over 64 kB are rejected the same way.

Server -> client commands:

* `{"type": "send_chat", "meeting_id", "data": {"text", "interaction_id"}}` (`interaction_id` is
  `null` for the greeting)
* `{"type": "speak", "meeting_id", "data": {"wav_b64", "text", "interaction_id"}}`

Commands go to every connected socket of the session. While no socket is connected, up to 20 are
kept and delivered to the next one (reconnects resume the same session). With policy `auto` and
chat replies on, the session starts with a `send_chat` greeting that identifies the assistant as an
AI; with `suggest`/`silent` an extension session posts nothing on its own.

## Response policies

| | voice/chat question addressed to the bot | dashboard ask with `broadcast` | wake-word "Yes?", search filler, translations |
|---|---|---|---|
| `auto` | answered and posted/spoken | posted | yes |
| `suggest` | `suggestion` event; posted after approve | posted (approval) | no |
| `silent` | answered privately, never posted | private | no |

In bot mode the greeting (which says the assistant is an AI) is posted with `auto` and `suggest`.

## Deviations and additions

* `POST /api/extension/sessions` returns **201** (like `POST /api/meetings`).
* PostgreSQL uses the **pg8000** driver (BSD-3-Clause) instead of psycopg 3, which is LGPL-3.0 and
  outside the allowed licences; `postgresql://` URLs are rewritten to `postgresql+pg8000://`.
* Summary objects also carry `"topics"` (as in the contract); older stored summaries may lack it.
* Additions beyond the contract: `ask.broadcast` in the extension stream, the `ping` reply, close
  codes, `diagnostics` fields, `pulls` in `GET /api/models`, extra fields in `/api/health`,
  `/api/config` and the `/ask` response.
* `privacy.require_consent` is stored and served; enforcing a consent prompt is up to the clients.

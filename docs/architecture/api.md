# Lumi backend API reference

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
| GET | `/api/health` | `{"ok", "llm", "search", "stt", "tts", "db": {"ok", "dialect", "pgvector"}, "vad": {"engine", "configured", "ok"}, "embedding": {"backend", "ok", "model", "store": "json\|pgvector"}, "cache": {"backend": "memory\|redis"}, "redis"?: {"ok"}, "bots": {"active", "limit"}, "extension_sessions": {"active", "limit"}, "desktop": bool, "setup": {"ready", "profile", "installing", "missing": [component ids]}, "runtime"?: {"backend": "llamacpp", "binary": bool, "chat": {"state", "model", "port", "restarts", "pid", "error"?}, "embedding": {...}}, "companion": {"pending", "join_policy", "snoozed", "calendar"?: {"calendars", "events", "ok"}}, "version"}` (`redis` only when `MA_REDIS_URL` is set; `runtime` only with the llama.cpp backend). `runtime.*.state`: `stopped`, `starting`, `ready`, `restarting`, `failed`, `missing_model`, `missing_binary`. With llama.cpp, `llm` is `{"ok", "model", "runtime", "error"?}` and `ok` is true when the binary and the model are present (the server starts on demand). `tts.fallback` names the engine used while Piper or its voice is missing |
| GET | `/api/config` | `{"app_name", "default_bot_name", "model", "whisper_model", "auth", "response_policy", "desktop", "llm_backend", "search_backend", "version"}` |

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

### Desktop companion

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/companion/detections` | `{"source": "desktop\|extension\|calendar" = "desktop", "app": "google_meet\|teams\|zoom\|webex\|slack\|other" = "other", "title"?, "url"? (http/https), "started_at"?}` | Detection (200). Also WS `meeting_detected`. A report of the same meeting (same link, compared by meeting code; without a link: same app and title) within 10 min of its last report returns the existing detection (and refreshes its `last_seen_at`) |
| GET | `/api/companion/detections` | `?active=true` | `[Detection]`, newest first; `active` = `status: "pending"` and not expired |
| POST | `/api/companion/detections/{id}/respond` | `{"action": "join\|decline\|always_app\|never_app\|snooze", "mode"?: "listen_local\|participant_bot", "snooze_minutes"? (1-10080, default 60)}` | `{"detection", "meeting"?, "stream_url"?}`. 404 unknown id; 422 with a clear `detail` when it cannot join (no link for `participant_bot`, not a Meet/Teams link, too many sessions) |
| GET | `/api/companion/calendar` | | `{"calendars": [{"index", "host", "ok", "fetched_at", "error"?}], "events", "upcoming": [{"uid", "title", "start", "end", "url", "app"}]}` (the calendar links themselves are never returned) |
| POST | `/api/companion/calendar/refresh` | | the same, after fetching the calendars now |

Detection: `{"id", "source", "app", "title", "url", "started_at", "decision": "ask|join|quiet|ignore", "reason",
"expires_at", "created_at", "last_seen_at", "status": "pending|joined|declined|expired|ignored", "meeting_id",
"mode": "listen_local|participant_bot"|null, "on_calendar": bool}`. `expires_at` is `created_at +
ask_timeout_s` (equal to `created_at` for `ignore`).

Policy (`settings.companion`): a snooze (`snooze_until` in the future) gives `ignore`; else the
per-app override `apps[app]` when not `inherit` (`ask`, `auto` = join, `quiet`, `never` = ignore);
else `join_policy` (`calendar`: `join` when the meeting matches a calendar event, else `ask`).
Calendar matching: same meeting link, else a similar title (ratio >= 0.6) for an event running or
starting within 15 minutes.

Respond:
* `join` with `listen_local` (the default `join_mode`) creates a meeting with `mode: "local"`,
  `platform` = the app, `response_policy: "suggest"` (`silent` for a `quiet` decision; never `auto`:
  a local session cannot post into the call), `voice_replies`/`chat_replies` false; `stream_url` is
  `/api/extension/sessions/{id}/stream` (the extension stream protocol). Answering `join` again while
  the session runs returns the same meeting.
* `join` with `participant_bot` starts the Meet/Teams bot (`mode: "bot"`, policy from the settings,
  `silent` for `quiet`).
* `always_app` / `never_app` set `companion.apps[app]` to `auto` / `never`, then join / decline.
* `snooze` sets `companion.snooze_until` to now + `snooze_minutes` and declines.
* With `join_mode: "participant_bot"` and a `join`/`quiet` decision for a Meet/Teams link, the backend
  starts the bot itself when the meeting is reported (the detection comes back `joined`).

The calendar watcher fetches `companion.calendar_ics_urls` every 10 min (ETag / If-Modified-Since) and
reports (`source: "calendar"`) events with a Meet/Teams/Zoom/Webex/Slack link that start within 3
minutes or are running.

### First-run setup

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/setup/status` | | `{"ready", "profile", "disk_free_bytes", "installing", "components": [Component]}` |
| POST | `/api/setup/install` | `{"components"?: [ids], "profile"?: "standard\|light"}` (both optional) | 202 `{"started": true, "profile", "components": [ids]}`. Default components: the required ones. 409 while a download runs, 422 unknown component/profile |
| POST | `/api/setup/cancel` | | `{"cancelled": bool}` (partial downloads are kept and resumed later) |
| GET | `/api/setup/about` | | `{"components": [{"id", "variant"?, "technical_name", "license", "homepage"?}], "mirror": bool}` for the About / licenses screen |

Component: `{"id": "llm|embedding|whisper|voice|vad|runtime", "name", "description", "required", "size_bytes",
"downloaded_bytes", "status": "missing|queued|downloading|verifying|ready|error", "error"?, "variant"?,
"technical_name", "license"}`. `name`/`description` are generic UI strings ("Language model"); the
technical name is for the About screen only. Events on `/api/ws`: `setup_progress` (Component, about
4 per second per component plus every status change) and `setup_done` `{"ready"}` (plus
`"cancelled": true` after a cancel). Details: [runtime.md](runtime.md).

### Support: crash reports and quick fixes
Details and the privacy rules: `docs/support/crash-reports.md`. Nothing here sends anything anywhere; the
GitHub links are opened and submitted by the person.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/support/crash-reports` | | `{"preference": "not_asked\|on\|off", "ask": bool, "offer": bool, "reports": [CrashReport + "summary"]}` |
| GET | `/api/support/crash-reports/{id}` | | `{"report", "text", "issue_url", "issue_has_everything"}`; 404 unknown id |
| POST | `/api/support/crash-reports/{id}/state` | `{"state": "new\|sent\|kept"}` | the report |
| DELETE | `/api/support/crash-reports/{id}` | | `{"deleted": true}`; 404 unknown id |
| DELETE | `/api/support/crash-reports` | | `{"deleted": n}` |
| GET | `/api/support/about` | | versions, OS, processor, `text` and a prefilled "Something isn't working" `issue_url` |
| POST | `/api/support/restart-engine` | | 202 `{"restarting": true}`; 409 outside the desktop app. The engine exits with code 75 and the app starts it again |

The choice is `privacy.crash_reports` in `/api/settings`.

### Settings

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/settings` | | Settings |
| PUT | `/api/settings` | partial Settings, deep-merged | Settings. 422 with `{"detail": [{"loc", "msg", "type"}]}` on invalid values or unknown keys; nothing is stored then |

Settings also have the `companion` section of the contract (`join_policy` ask/auto/calendar/quiet/never,
`join_mode` listen_local/participant_bot, `apps.<google_meet|teams|zoom|webex|slack|other>`
inherit/ask/auto/quiet/never, `snooze_until` ISO 8601 or null (stored in UTC), `ask_timeout_s` 5..600,
`remind_consent`, `calendar_ics_urls` (up to 10 http(s) links; `webcal://` is turned into `https://`),
`show_companion`, `launch_at_login`). The default `bot_name` is `Lumi`.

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
| GET | `/api/models` | | `{"llm": {"current", "available": [{"name", "size", "modified_at"}], "error"?, "backend"?}, "embedding": {"current"}, "whisper": {"current", "device", "options": [...]}, "tts": {"current", "backend", "voices": [...]}, "pulls": [model_pull state]}`. With llama.cpp, `llm.current`/`available` are the downloaded GGUF files and `backend` is `llamacpp` |
| POST | `/api/models/pull` | `{"name"}` (`[\w.:/@+-]`, ≤200) | (Ollama only; 409 with llama.cpp: use `/api/setup/install`) 202 `{"started": true}`, or `{"started": false, "detail": "already in progress"}` for a pull of the same name that is still running. Progress: `model_pull` events `{"name", "status", "completed", "total", "error"?}` on `/api/ws` (`meeting_id: ""`), at most every 0.5 s plus every status change; the last one has `status: "success"` or `"error"` |

### History, stats, data

| Method | Path | Query | Returns |
|---|---|---|---|
| GET | `/api/searches` | `meeting_id?`, `limit=50` (1-500) | `[Search record]`, newest first; playground searches have `meeting_id: null` |
| GET | `/api/sources` | `meeting_id?`, `limit=100` (1-1000) | `[{"url", "title", "domain", "times_cited", "last_cited_at", "meetings": [id]}]` from answered/approved interactions, most cited first |
| GET | `/api/activity` | `meeting_id?`, `limit=100` (1-1000) | `[Activity]`, newest first |
| GET | `/api/stats` | | `{"meetings_total", "meetings_live", "minutes_transcribed", "questions_answered", "searches", "avg_answer_latency_ms", "last_7_days": [{"date", "meetings", "questions"}]}` (`questions_answered` counts answered + approved) |
| DELETE | `/api/data` | `confirm=true` | `{"deleted_meetings": n}`: all meetings, transcripts, interactions, searches, activity, semantic memory and the search cache. Runtime settings are kept. 400 without `confirm=true`, 409 while meetings are live |

### Sharing

Connections (`/api/sharing/connections…`) and preview-then-send shares of one meeting
(`POST /api/meetings/{id}/share/preview`, `POST /api/meetings/{id}/share`, `GET /api/meetings/{id}/shares`):
see [docs/integrations/sharing.md](../integrations/sharing.md#api) (chat, docs, task tools, CRMs and webhooks). Not in the extension token's scope.

### Phone reading

`GET/PUT /api/phone`, `POST /api/phone/pairings`, `DELETE /api/phone/devices[/{id}]`: see
interfaces.md, "Phone reading", and phone.md.

### Playground (no meeting)

`POST /api/assistant/ask` (`{"question", "force_search", "language"}` -> adds `grounded`),
`/api/assistant/translate`, `/api/assistant/speak`, `/api/assistant/transcribe`: unchanged.
Searches and activity from the playground are recorded with `meeting_id: null`.

## WebSockets

### `/api/ws?meeting=<id|*>&token=`
Every message: `{"type", "meeting_id", "data"}`. Types: `status`, `segment`, `segment_update`,
`thinking`, `progress`, `interaction`, `suggestion`, `notes`, `summary`, `activity`, `speaking`,
`error`, `model_pull`, `meeting_detected`, `detection_updated`, `setup_progress`, `setup_done`, `ping`
(sent after 25 s without other events). `meeting=*` also receives global events (`model_pull`,
playground `activity`, the companion and setup events), which carry `meeting_id: ""`.

* `suggestion` is published once when a suggested interaction is created; approve/dismiss publish
  `interaction` with the new status.
* `activity` data is an Activity row (`agent` is one of coordinator, listening, transcription,
  context, intent, research, answer, translation, voice, memory, summary).

### `/api/extension/sessions/{id}/stream?token=`

The desktop companion's local sessions (`mode: "local"`, from `respond` with `listen_local`) use this
same stream. Close codes: `4401` bad token, `4404` no live extension or local session with that id, `4410` the session is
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
* v2 additions: Meeting `mode` can be `local` and its `platform` can then be `zoom`, `webex`,
  `slack` or `other` (local sessions need no link: `url` may be empty); detections carry
  `source`, `started_at`, `created_at`, `last_seen_at`, `status`, `meeting_id`, `mode`,
  `on_calendar` beyond the contract's fields; setup components carry `required`, `variant`,
  `technical_name`, `license`; `/api/setup/status` has `installing`; `/api/setup/about`,
  `/api/companion/calendar` and `/api/companion/calendar/refresh` are additions.
* The light profile's language model is Qwen3 1.7B **Q8_0** (the official repository's
  quantisation), not Q4_K_M; see runtime.md.

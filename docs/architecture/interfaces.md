# MeetMind AI: shared interfaces (contract)

This file is the contract between the backend (`services/api`), the dashboard (`apps/dashboard`),
the website (`apps/website`), the Chrome extension (`apps/extension`) and the desktop app
(`apps/desktop`). Change it only through the coordinator. All JSON uses snake_case.
Times are ISO 8601 UTC strings. The backend listens on `http://localhost:8000` by default.

## Auth

- If `MA_API_TOKEN` is set, every `/api/*` call needs `Authorization: Bearer <token>`; WebSockets and
  downloads take `?token=<token>`.
- `POST /api/auth/login {"password"}` -> `{"token", "expires_at"}` when `MA_ADMIN_PASSWORD` is set
  (signed session token, 7 days). Either the API token or a session token is accepted.
- `GET /api/auth/status` (no auth) -> `{"auth_required": bool, "password_login": bool}`.
- CORS allows the dashboard origin and `chrome-extension://*` origins.

## Core objects

Meeting:
```json
{"id": "str", "title": "str", "url": "str", "platform": "google_meet|teams|mock_meet|mock_teams|unknown",
 "mode": "bot|extension", "bot_name": "Lumi", "status": "pending|launching|joining|waiting_admission|in_meeting|ending|ended|failed",
 "status_detail": "str", "language": "", "translate_to": "", "response_policy": "auto|suggest|silent",
 "voice_replies": true, "chat_replies": true, "post_translations": false, "participants": ["Priya", "Sam"],
 "created_at": "...", "started_at": "...|null", "ended_at": "...|null", "summary": Summary|null}
```
Summary: `{"title","overview","key_points":[],"decisions":[],"action_items":[{"owner","task","due"}],"open_questions":[],"topics":[]}`

Segment: `{"id": int, "meeting_id", "created_at", "offset_s", "duration_s", "speaker", "source": "audio|chat|assistant", "text", "language", "translation"}`

Interaction (a question and its answer):
```json
{"id": int, "meeting_id", "created_at", "channel": "voice|chat|dashboard|extension", "asked_by", "question", "answer",
 "status": "answered|suggested|approved|dismissed",
 "sources": [{"index": 1, "title", "url", "domain", "snippet", "score": 0.0-1.0, "engine"}],
 "used_search": bool, "grounded": bool, "latency_ms": int}
```
- `[n]` markers in `answer` refer to `sources[].index`. Sentences with a marker are retrieved facts;
  the model is told to prefix its own interpretation with "My take:"; `grounded` is true when every
  factual sentence carries a citation.

Search record: `{"id", "meeting_id"|null, "created_at", "query", "cached": bool, "latency_ms", "results": [Source]}`

Activity (agent monitor): `{"id", "meeting_id"|null, "created_at", "agent", "action", "detail", "duration_ms", "status": "ok|error|skipped"}`
Agent names: `coordinator, listening, transcription, context, intent, research, answer, translation, voice, memory, summary`.

## REST endpoints

Existing (keep working): `GET /api/health`, `GET /api/config`, `GET|POST /api/meetings`,
`GET /api/meetings/detect?url=`, `POST /api/meetings/test?platform=meet|teams`, `GET|DELETE /api/meetings/{id}`,
`POST /api/meetings/{id}/stop|ask|simulate|summary`, `GET /api/meetings/{id}/export?format=md|txt|srt|json`,
`POST /api/assistant/ask|translate|speak|transcribe`, `WS /api/ws?meeting=<id|*>`.

`GET /api/meetings/{id}` returns `{"meeting", "segments", "interactions", "notes", "live", "diagnostics"}`.

New:

| Method | Path | Body / query | Returns |
|---|---|---|---|
| POST | `/api/extension/sessions` | `{"meeting_url", "title"?, "bot_name"?, "language"?, "translate_to"?, "response_policy"? = "suggest", "voice_replies"? = false, "chat_replies"? = true}` | Meeting (`mode: "extension"`, status `in_meeting`) |
| WS | `/api/extension/sessions/{id}/stream?token=` | see below | events |
| POST | `/api/meetings/{id}/interactions/{iid}/approve` | `{"chat": bool, "voice": bool}` | Interaction (`status: approved`) |
| POST | `/api/meetings/{id}/interactions/{iid}/dismiss` | | Interaction (`status: dismissed`) |
| DELETE | `/api/meetings/{id}/memory` | | `{"deleted": true}` (notes + semantic memory, keeps transcript) |
| DELETE | `/api/data?confirm=true` | | `{"deleted_meetings": n}` (everything) |
| GET | `/api/settings` | | Settings |
| PUT | `/api/settings` | partial Settings (deep merge) | Settings |
| GET | `/api/models` | | `{"llm": {"current", "available": [{"name","size","modified_at"}]}, "embedding": {"current"}, "whisper": {"current", "options": [...]}, "tts": {"current", "voices": [...]}}` |
| POST | `/api/models/pull` | `{"name"}` | 202 `{"started": true}`; progress as WS events `model_pull` `{"name","status","completed","total"}` |
| GET | `/api/searches` | `?meeting_id=&limit=50` | `[Search record]`, newest first |
| GET | `/api/sources` | `?meeting_id=&limit=100` | `[{"url","title","domain","times_cited","last_cited_at","meetings":[id]}]` |
| GET | `/api/activity` | `?meeting_id=&limit=100` | `[Activity]`, newest first |
| GET | `/api/stats` | | `{"meetings_total","meetings_live","minutes_transcribed","questions_answered","searches","avg_answer_latency_ms","last_7_days":[{"date","meetings","questions"}]}` |

Settings:
```json
{"assistant": {"bot_name": "Lumi", "response_policy": "auto|suggest|silent", "voice_replies": true, "chat_replies": true},
 "models": {"llm_model": "qwen3:4b", "embedding_model": "nomic-embed-text", "whisper_model": "small", "whisper_device": "auto", "tts_backend": "piper", "piper_voice": "en_US-ljspeech-medium"},
 "audio": {"vad_engine": "silero|energy", "vad_threshold_db": -42, "vad_silence_ms": 700},
 "language": {"spoken_language": "", "translate_to": "", "post_translations": false, "summary_language": ""},
 "privacy": {"retention_days": 0, "require_consent": true},
 "search": {"results": 6, "pages_to_read": 3, "cache_ttl_s": 3600, "safe_search": 1}}
```
`retention_days: 0` means keep forever.

## WebSocket events (`/api/ws` and the extension stream)

Every message: `{"type": str, "meeting_id": str, "data": ...}`. Types:
`status` (Meeting), `segment` / `segment_update` (Segment), `thinking` `{"question","asker","channel"}`,
`progress` `{"question","stage"}`, `interaction` (Interaction, also for updates),
`suggestion` (Interaction with `status: suggested`), `notes` `{"notes"}`, `summary` (Summary),
`activity` (Activity), `speaking` `{"text","duration_s"}`, `error` `{"message"}`, `model_pull`, `ping`.

## Extension stream protocol

`WS /api/extension/sessions/{id}/stream?token=`

Client -> server:
- **binary frames**: raw PCM, signed 16-bit little-endian, mono, **16 000 Hz**, any length (about 100-500 ms per frame is ideal).
- text JSON:
  - `{"type": "chat", "sender": "Priya", "text": "..."}` a message read from the Meet chat panel
  - `{"type": "participants", "names": ["Priya", "Sam"]}`
  - `{"type": "ask", "question": "..."}` a question typed in the extension
  - `{"type": "chat_sent", "text": "..."}` the extension posted this text into the Meet chat (so it is not processed as a new message)
  - `{"type": "stop"}` end the session (server finalises and sends `status` ended + `summary`)
  - `{"type": "ping"}`

Server -> client: all the events above, plus two commands:
- `{"type": "send_chat", "data": {"text": "...", "interaction_id": 12}}` ask the content script to type `text`
  into the Meet chat. Sent only when the policy is `auto` with chat replies on, or after an approval with `chat: true`.
- `{"type": "speak", "data": {"wav_b64": "...", "text": "...", "interaction_id": 12}}` audio to play
  (only when voice replies are on, or after an approval with `voice: true`).

With policy `suggest` the server sends `suggestion` events instead and waits for
`POST .../approve` (or the WS message `{"type": "approve", "interaction_id": 12, "chat": true, "voice": false}`,
or `{"type": "dismiss", "interaction_id": 12}`). With `silent` it only transcribes and answers questions asked
explicitly from the extension or dashboard, never posting into the meeting.

## Desktop app

The Tauri app talks to the same backend URL (default `http://localhost:8000`) and uses
`GET /api/health` for its tray status. It embeds the dashboard build.

---

# v2: Lumi desktop companion (one-download app)

The product is now **Lumi** (wake phrase "Hey Lumi", default `bot_name` "Lumi"). End users install one
desktop app; it runs the backend as a sidecar, runs the language model itself and downloads models on
first launch. Docker stays available for self-hosted servers. Brand: `packages/ui/brand.md`.

## Join permission levels (settings.companion)

```json
"companion": {
  "join_policy": "ask | auto | calendar | quiet | never",
  "join_mode": "listen_local | participant_bot",
  "apps": {"google_meet": "inherit", "teams": "inherit", "zoom": "inherit", "webex": "inherit", "slack": "inherit", "other": "inherit"},
  "snooze_until": null,
  "ask_timeout_s": 45,
  "remind_consent": true,
  "calendar_ics_urls": [],
  "show_companion": true,
  "launch_at_login": true
}
```
- `ask` (default): **Always ask** - "Hey, can I join in?"
- `auto`: **Join without asking** - joins and shows a notice with a one-click Leave.
- `calendar`: **Join meetings on my calendar, ask for the rest** (meetings matched from `calendar_ics_urls`).
- `quiet`: **Join quietly** - joins without asking but only listens and takes notes (meeting `response_policy` = `silent`).
- `never`: **Never join** (paused). `snooze_until` (ISO time) pauses temporarily ("for 1 hour", "until tomorrow").
- `apps.<app>`: per-app override, one of `inherit | ask | auto | quiet | never`.
- `join_mode`: `listen_local` (default) = Lumi listens on this computer (system audio + microphone), no bot appears
  in the call; `participant_bot` = Lumi joins Google Meet / Teams as a visible AI participant (needs the meeting URL).

## Companion endpoints

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/companion/detections` | `{"source": "desktop|extension|calendar", "app": "google_meet|teams|zoom|webex|slack|other", "title"?, "url"?, "started_at"?}` | `{"id", "app", "title", "url", "decision": "ask|join|quiet|ignore", "reason", "expires_at"}`; also publishes WS `meeting_detected` with the same object. Duplicate detections of the same meeting within 10 min return the existing one. |
| GET | `/api/companion/detections?active=true` | | list of detections |

Detection objects also carry `status` (`pending|joined|declined|snoozed|expired|ignored`), `meeting_id`
(once joined), `source`, `mode`, `on_calendar`, `created_at`, `last_seen_at` and `started_at`, so every client
can tell when another client already answered the prompt.
| POST | `/api/companion/detections/{id}/respond` | `{"action": "join|decline|always_app|never_app|snooze", "mode"?: "listen_local|participant_bot", "snooze_minutes"?}` | `{"detection", "meeting"?: Meeting, "stream_url"?: str}`. `join` with `listen_local` creates a session with `mode: "local"` (same stream protocol as the extension; `stream_url` is the WS path). `always_app`/`never_app` also update `companion.apps[app]` and then join/decline. `participant_bot` needs `url` and starts the bot. |

The policy is evaluated in the backend (single source of truth). The desktop app, the extension and the
calendar watcher all report detections there; the desktop app shows the prompt for `decision: "ask"` and
starts capture itself for `join`/`quiet` in `listen_local` mode.

## First-run setup (models are downloaded by the app, never by the user)

| Method | Path | Returns |
|---|---|---|
| GET | `/api/setup/status` | `{"ready": bool, "profile": "standard|light", "disk_free_bytes", "components": [{"id": "llm|embedding|whisper|voice|vad|runtime", "name", "description", "size_bytes", "status": "missing|queued|downloading|verifying|ready|error", "downloaded_bytes", "error"?}]}` |
| POST | `/api/setup/install` | body `{"components"?: [ids], "profile"?: "standard|light"}` -> 202; progress via WS `setup_progress` (component object) and `setup_done` |
| POST | `/api/setup/cancel` | stops downloads |

`profile`: `standard` = Qwen3 4B (Q4_K_M), Whisper small; `light` = Qwen3 1.7B, Whisper base (for 8 GB machines).
Public names in the UI are generic ("Language model", "Speech recognition", "Voice"); technical names only
in the About/licenses screen.

## Local runtime

- `MA_LLM_BACKEND=llamacpp`: the backend starts a bundled `llama-server` (llama.cpp, MIT) on a free
  loopback port with the downloaded GGUF and talks to its OpenAI-compatible `/v1/chat/completions` and
  `/v1/embeddings`. `MA_LLAMA_SERVER_BINARY` points at the binary (the desktop app sets it to its bundled
  sidecar). `ollama` stays supported.
- `MA_SEARCH_BACKEND=builtin|searxng`: `builtin` (desktop default) queries public sources directly
  (DuckDuckGo HTML, Wikipedia API) with no account or key; `searxng` uses `MA_SEARXNG_URL`.

## New WebSocket events
`meeting_detected` (detection), `detection_updated` (detection), `setup_progress` (component), `setup_done` `{"ready"}`.

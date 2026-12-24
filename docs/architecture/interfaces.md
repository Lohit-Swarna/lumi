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

# v3: work like Claude Meetings

Source of the feature list: Anthropic's announcement "Introducing Claude Meetings"
(https://claude.com/blog/claude-meetings) and its launch video. Lumi keeps its own rules
(local models only, no audio saved, identifies as an AI, never bypasses admission).

| Claude Meetings | Lumi v3 |
|---|---|
| Joins as a visible participant and posts a notice in chat | `companion.join_mode` default `auto`: visible participant when the link is Google Meet or Teams, listening on this computer otherwise. The notice says transcript and notes are kept and no audio is saved. |
| Answers in writing by default | `assistant.voice_replies` default `false` (spoken answers are opt-in). |
| Asks before using a tool the first time; a yes applies going forward | Tool approvals (below). Web search is Lumi's tool. |
| Builds docs and whiteboards live from what was said | Artifacts: `doc` and `whiteboard` (below). |
| Writes notes and action items | Live notes (existing) plus live action items, both editable. |
| Shares a recap before the call ends | "Lumi, share a recap", `/recap`, or the dashboard button; posts notes so far plus action items. |
| A page per meeting with notes, transcript, action items, plan, whiteboard | Dashboard meeting page `/meetings/:id`; export of the whole page. |
| Ask later about past meetings | `POST /api/memory/ask` and the dashboard "Ask your meetings" page. |
| Add to upcoming meetings from the calendar; auto-join | Per-event choice on calendar events (below). |
| Outside guests: notice posted, no chat replies (or stay out) | `guests` settings (below). |
| Saves transcript, summary and screen descriptions, not audio | Transcript and summary; no audio. Screen descriptions are not built. |

## Meeting object additions

`GET /api/meetings/{id}` and the `status` event's meeting dict gain:

```jsonc
{
  "notes": "markdown",            // = running notes; editable
  "notes_locked": false,          // true after a person edits notes: Lumi stops rewriting them
  "action_items": [               // live + final; editable
    {"id": "a1b2", "text": "Send the venue shortlist", "owner": "Priya", "due": "Friday",
     "done": false, "source": "lumi" /* lumi | you */, "edited": false}
  ],
  "guests": ["Sam (Acme)"],       // participants Lumi counts as outside guests
  "guest_mode": "notes_only",     // effective mode for this meeting, see Guests
  "tool_grants": {"web_search": "meeting"} // once | meeting | always | deny, per tool
}
```

Endpoints:

- `PUT /api/meetings/{id}/notes` `{notes}` → meeting; sets `notes_locked=true`.
- `POST /api/meetings/{id}/notes/unlock` → meeting; Lumi updates notes again.
- `PUT /api/meetings/{id}/action-items` `{items: ActionItem[]}` → `{items}`. Items sent by a person keep
  `source` as given; any changed Lumi item gets `edited: true`; Lumi never rewrites or removes edited
  items or `source: "you"` items, and keeps `done`.
- `POST /api/meetings/{id}/recap` `{post: bool}` → `{text, posted}`; `post: true` posts in the call
  under the response policy and guest mode.

WebSocket: `action_items` `{items}`; `notes` keeps `{notes}` and adds `{locked}`.

## Artifacts (docs and whiteboards)

```jsonc
// Artifact
{"id": "art_…", "meeting_id": "…", "kind": "doc" /* doc | whiteboard */, "title": "Offsite plan",
 "status": "drafting" /* drafting | ready | failed */, "request": "draft a plan for the offsite",
 "requested_by": "Priya", "created_at": "…", "updated_at": "…", "version": 3, "error": "",
 "content": {"markdown": "# Offsite plan\n…"}                       // doc
 // whiteboard: {"notes": [{"id": "n1", "text": "Lisbon", "x": 40, "y": 60, "color": "yellow",
 //                         "group": "Options"}], "groups": ["Options", "Decisions", "Open questions"]}
}
```

- `GET /api/meetings/{id}/artifacts` → `{artifacts}` (newest first).
- `POST /api/meetings/{id}/artifacts` `{kind, request, title?}` → 202 artifact with `status: drafting`;
  Lumi drafts from the conversation so far, then `ready` (or `failed` with `error`).
- `GET /api/artifacts/{aid}`; `PUT /api/artifacts/{aid}` `{title?, content?, version}` → artifact
  (`version` must match, else 409 with the current artifact in `detail.current`); `DELETE` → 204.
- `POST /api/artifacts/{aid}/revise` `{request}` → 202; Lumi updates it using the conversation and the
  current content, keeping what people wrote unless asked to change it.
- In the call: "Lumi, draft/write/start a doc/plan/agenda/brief …" → doc; "Lumi, put … on a whiteboard /
  brainstorm board / sticky notes" → whiteboard; chat `/doc <request>` and `/board <request>`.
  Lumi then posts one line in chat: `I started "<title>". It's on this meeting's page in Lumi.`
- WebSocket: `artifact` `{artifact}` on create and every update (drafting, ready, edited).
- Whiteboard coordinates are in a 1200 × 800 board space.

## Tool approvals

Runtime setting `tools`: `{"web_search": "ask" | "allow" | "never", "approval_timeout_s": 90}`; default
`ask`. When an answer needs a web search and the tool is `ask` with no grant for this meeting:

1. Lumi publishes `tool_approval` `{id, meeting_id, tool: "web_search", question, query, asker, channel,
   expires_at}`; in `auto` policy with chat replies on it posts in chat:
   `I'd need to search the web for that. Waiting for an OK.`
2. The owner answers `POST /api/meetings/{id}/tool-approvals/{approval_id}` `{decision}` where decision is
   `once` (this question), `meeting` (rest of this meeting), `always` (sets `tools.web_search=allow`),
   or `deny` → `{approval}`. Event `tool_approval_resolved` `{id, decision}`.
3. On `deny` or timeout Lumi answers without the web and says it didn't search.
`GET /api/meetings/{id}/tool-approvals` lists pending ones. `never` means never search.

## Guests

Runtime setting `guests`: `{"mode": "notes_only" | "allow" | "stay_out", "team_domains": ["acme.com"],
"team_names": ["Priya Shah"]}`; default `notes_only`. A participant is a guest when Lumi has a team
list and the name does not match it, or when a calendar attendee's email domain is not a team domain.
With no team list, nobody counts as a guest.

- `notes_only`: Lumi still posts its notice, transcribes and takes notes, but posts no answers, recaps
  or doc notices in the call; answers go to the owner's apps only.
- `stay_out`: the companion does not offer to join a calendar meeting with outside attendees
  (detection `decision: "never"`, reason "Outside guests are invited"), and a running session leaves
  when a guest appears (meeting ends with reason "An outside guest joined").
- `allow`: guests change nothing.

## Calendar: per-meeting choice

`GET /api/companion/calendar` events gain `key`, `attendees` (emails), `has_guests`, `lumi`:
`"auto" | "join" | "skip"`. `PUT /api/companion/calendar/events/{key}` `{lumi}` stores the choice in
`companion.event_choices` (key → join|skip, pruned after the event ends). `join` joins when the meeting
starts without asking (still subject to `stay_out`); `skip` never offers; `auto` follows `join_policy`.

## Asking about past meetings

`POST /api/memory/ask` `{question, meeting_ids?: string[], days?: int}` →
`{answer, citations: [{index, meeting_id, title, date, offset_s, quote}], searched_meetings}`.
Lumi searches stored passages, notes, summaries and action items across meetings and answers only
from them, citing `[n]`; with nothing relevant it says it found nothing.

## companion settings changes

`join_mode`: `"auto" | "listen_local" | "participant_bot"`, default `auto`.

## Backend notes (clarifications of the v3 contract, as implemented)

- **Calendar**: `GET /api/companion/calendar` keeps `calendars` and `events` (a count); `upcoming` lists every
  meeting with a link that has not ended yet (the calendar window, about two days ahead), each with `key`
  (opaque, `[A-Za-z0-9_-]`), `attendees`, `has_guests`, `lumi`. Meeting links are shown without their query
  (Zoom/Webex passwords). `PUT /api/companion/calendar/events/{key}` returns that event object; unknown key
  404, malformed key or a finished event 422; `lumi: "auto"` removes the stored choice. A `join` choice still
  yields to a snooze, to a `never` policy or app rule (`ignore`) and to `quiet` (joins quietly).
- **Detections** carry `has_guests`; decision `never` (stay_out) has status `ignored`.
  `POST .../respond` also accepts `mode: "auto"`.
- **Tool approvals**: approval objects in `GET .../tool-approvals` and in the decision response also carry
  `status` (`pending|once|meeting|always|deny|expired`) and `created_at`. When nobody answers in time (or the
  meeting ends) `tool_approval_resolved` has `decision: "expired"`, which acts like `deny`. `meeting` and
  `always` cover the rest of the meeting (`tool_grants.web_search` keeps the last decision); `deny` and `once`
  cover one question. Questions typed by the owner (channel `dashboard` or `extension`) and the playground
  never wait for a prompt. A decision on an unknown approval is 404, a second decision 409.
- **Artifacts**: `DELETE` publishes `artifact` `{artifact: {..., deleted: true}}`. Whiteboard notes are laid
  out as 160 x 100 cards; colors Lumi uses: `yellow|blue|green|pink|purple|orange` (saves accept any lower-case
  word or `#rrggbb`); coordinates are clamped to the 1200 x 800 board. Revising an artifact that is still
  drafting is 409. A save by a person while Lumi drafts wins (the draft is dropped).
- **Notes and action items**: chat messages count towards the live notes refresh like spoken lines; a recap
  (voice, `/recap`, the button) refreshes the action items first. `PUT .../action-items` replaces the list:
  Lumi items left out are deleted and not added back during the meeting. Recap text:
  `Recap so far:\n<notes>\n\nOpen action items:\n- Owner: task (due …)`. `POST .../recap` on a finished meeting
  returns its stored notes and items with `posted: false`. `/summary` stays an alias of `/recap`;
  `/whiteboard` of `/board`.
- **Guests (notes_only)**: answers are stored with status `answered` and sent to the owner's apps only;
  approving a suggestion while guests are present is 409. The meeting's `guest_mode` is the setting at start.
- **Memory ask**: citations also carry `kind` (`transcript|notes|summary|action_item`); `date` is the
  meeting's start (ISO date-time); `offset_s` is null for notes, summaries and action items;
  `searched_meetings` is a count.

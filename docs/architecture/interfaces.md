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
| Shares a recap before the call ends | "Lumi, share a recap" or the dashboard button; posts notes so far plus action items. `/summary` posts the notes, `/actions` the open items (see "Slash commands"). |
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
  (voice, the button, `/actions`, `/recap`) refreshes the action items first. `PUT .../action-items` replaces the list:
  Lumi items left out are deleted and not added back during the meeting. Recap text:
  `Recap so far:\n<notes>\n\nOpen action items:\n- Owner: task (due …)`. `POST .../recap` on a finished meeting
  returns its stored notes and items with `posted: false`. `/whiteboard` stays an alias of `/board`.
- **Guests (notes_only)**: answers are stored with status `answered` and sent to the owner's apps only;
  approving a suggestion while guests are present is 409. The meeting's `guest_mode` is the setting at start.
- **Memory ask**: citations also carry `kind` (`transcript|notes|summary|action_item`); `date` is the
  meeting's start (ISO date-time); `offset_s` is null for notes, summaries and action items;
  `searched_meetings` is a count.

# v4: final product ("production") contract

Spec: Lohitt's final brief (sign-in with Google/Microsoft/Claude; GitHub added 2026-12-28, Lumi joins as its own participant on
Meet/Teams/Zoom from the user's computer, real-world call handling, no technical words for users, Mac system
audio, signed installers + auto-updates, real-model harness). Participant display name is exactly **"Lumi"**;
the join notice in chat still says Lumi is an AI assistant taking notes. Ownership per workstream is in
`agents/tasks/README.md` (v4).

## Accounts and sign-in (desktop app owns tokens; engine never sees refresh tokens)

Providers, in display order: `google`, `github`, `microsoft`, `claude`. OAuth 2.0 authorization code + PKCE
(S256), `state`, `nonce` (OpenID providers only), system browser, loopback redirect
`http://127.0.0.1:<random port>/callback` (Google, GitHub, Claude) and `http://localhost:<port>/callback`
(Microsoft). ID token validated (JWKS signature, iss, aud, exp, nbf, nonce). GitHub is not OpenID Connect:
the code exchange sends the client secret, and the identity comes from `GET https://api.github.com/user`
(numeric `id` → `sub`, `name` or `login`, `avatar_url`) and `GET /user/emails` (primary verified address,
else any verified one, else the public profile address, else empty).

| provider | issuer / discovery | sign-in scopes | calendar scopes (separate consent step) |
|---|---|---|---|
| google | `https://accounts.google.com` | `openid email profile` | `https://www.googleapis.com/auth/calendar.events.owned.readonly` (incremental, `include_granted_scopes=true`, `access_type=offline`, `prompt=consent`) |
| microsoft | `https://login.microsoftonline.com/common/v2.0` | `openid email profile offline_access User.Read` | `Calendars.Read` |
| github | none (authorize `https://github.com/login/oauth/authorize`, token `https://github.com/login/oauth/access_token`, form body + client secret; errors can come as HTTP 200 with `error`) | `read:user user:email`, `prompt=select_account` | none (no calendar) |
| claude | `https://identity.anthropic.com/users` (authorize `https://auth.claude.com/oauth/authorize`, token `https://auth.claude.com/v1/oauth/token`, JSON body) | `openid email profile offline_access` | none (no calendar) |

Client IDs come from build-time env `LUMI_GOOGLE_CLIENT_ID`, `LUMI_GOOGLE_CLIENT_SECRET` (Google "Desktop
app" clients require it; it is not confidential), `LUMI_GITHUB_CLIENT_ID` + `LUMI_GITHUB_CLIENT_SECRET`
(GitHub OAuth App; GitHub is hidden unless both are set), `LUMI_MICROSOFT_CLIENT_ID`, `LUMI_CLAUDE_CLIENT_ID`, or a
dev override file `oauth.json` in the app config dir. A provider without a client ID is hidden. Dev builds
with no provider show "Continue without an account" (release builds do not). Claude sign-in is a public beta
(launched 2026-12-16); the client must be registered in the Claude Console (Admin, "Sign in with Claude for
individuals", redirect `http://localhost:*/callback` / `http://127.0.0.1:*/callback`).

Storage: refresh tokens in the OS keychain (service `ai.lumi.desktop`, account `<provider>:<sub>`), never on
disk in plain text, never sent to the engine. GitHub has no refresh token: its (non-expiring) access token is
kept there instead, only to revoke it at sign-out (`DELETE https://api.github.com/applications/{client_id}/token`,
HTTP Basic with the client id and secret). Account list (no secrets) in `accounts.json`.

Desktop → engine (local, authenticated with the engine's local token):

- `PUT /api/account` `{provider, sub, email, name, picture, calendar: {provider, access_token, expires_at} | null}`
  → `{account}`. The desktop pushes a fresh calendar access token before expiry (≤ every 50 min).
- `GET /api/account` → `{account | null, calendar: {connected, provider, last_sync, error}}` (no tokens).
- `DELETE /api/account` → 204 (sign-out: engine forgets the identity and calendar token).
- `POST /api/account/delete-all-data` → 204: deletes meetings, transcripts, artifacts, memory, detections,
  settings back to defaults; keeps downloaded models unless `{models: true}`.
- Engine uses the account to: name the owner (`owner_name`, `owner_email`) for owner-only actions; fetch
  calendars (Google Calendar `events.list` on `primary`, Graph `GET /me/calendarView`) into the same
  CalendarEvent list as ICS (attendee emails, organizer, online meeting link from `hangoutLink` /
  `conferenceData` / `onlineMeeting.joinUrl` / location / description); build recap-email compose links.
- WS event `account` `{account|null}`.

Desktop UI: onboarding starts with "Continue with Google / GitHub / Microsoft / Claude" (+ consent screen "Let Lumi see
your upcoming meetings" for Google/Microsoft with Skip), then model setup. Settings > Account: who is signed
in, switch account (sign in another, pick active), sign out, "Delete all my data" (confirm dialog).

## Extension pairing (no settings to type)

Chrome native messaging host `ai.lumi.desktop`. The desktop app writes host manifests on every start
(idempotent) for Chrome, Chrome Beta, Chromium, Edge, Brave (Linux/macOS JSON files in each browser's
`NativeMessagingHosts`, Windows `HKCU\Software\<vendor>\NativeMessagingHosts\ai.lumi.desktop`), path =
the Lumi executable; `allowed_origins` = `chrome-extension://<LUMI_EXTENSION_ID>/` (stable ID from the `key`
in the extension manifest; Chrome Web Store ID added at release via build env `LUMI_EXTENSION_IDS`).
When the executable is started with a `chrome-extension://…` argument it runs as the host (no window).

Protocol (length-prefixed JSON, one request → one response):
- → `{"type": "pair", "version": 1}`
- ← `{"type": "paired", "engine_url": "http://127.0.0.1:<port>", "token": "<extension token>",
  "account": {"name","email","picture"} | null, "app_version": "x.y.z"}` |
  `{"type": "not_running"}` (app installed but closed; the host starts the app in the background and
  returns `starting`, the extension retries) | `{"type": "error", "message"}`.
The running app publishes `{port, extension_token, pid}` in `<app data dir>/engine.json` (0600). The
extension token is a separate engine token limited to the extension endpoints.

Extension UI words: never "backend", "server", "localhost", "token", "API", "URL". States: "Connected to
Lumi" / "Open Lumi on this computer" (button opens the download page if the host is missing) / "Lumi is
starting…". Team-server address lives under Options > "For IT teams" only.

## Meeting bot (engine, runs on the user's computer)

Platforms: `google_meet`, `teams`, `zoom` (web client `https://app.zoom.us/wc/join/<id>` with `pwd`).
Browser: the user's Chrome/Edge (desktop) or bundled Chromium (server), new headless mode by default,
`--use-fake-device-for-media-stream` with `--use-file-for-fake-video-capture=<orb.y4m>` so Lumi's camera shows
the violet orb (Lumi has no account avatar as a guest), audio out through the existing injected track.
Display name `Lumi` (configurable `assistant.bot_name`).

Selectors live in `services/api/app/meetings/selectors/<platform>.json` with `"version"` and
`"checked": "<date>"`; each platform has a `self_check()` run after join that verifies the chat, leave,
participant list and caption/speaker elements; failures publish `platform_changed`.

Join outcomes (meeting `status` / `status_detail` and `join_outcome`):
`joined` | `waiting_admission` | `declined` (host said no: stay out, tell the user, **no** fallback) |
`removed` (taken out by host: stay out, tell the user) | `ended` | `failed:<reason>` (technical:
**fallback** to local listening when the desktop is running, published as `fallback_local` with the reason) |
`auth_required` (meeting needs a signed-in account; fallback).
Real-world handling: lobby wait up to `bot.admission_timeout_s` (default 600); network drop → rejoin up to 3
times within 5 minutes (`rejoining` status); host mutes Lumi → stop speaking, answer in chat, tell the user;
max stay `bot.max_duration_h` (default 8); leave when Lumi is the only participant for
`bot.alone_timeout_s` (default 120) or the call ends.

New `BotCallbacks` (optional, default no-op): `on_speaker(name: str, start: float, end: float | None)`
(active speaker changes, monotonic seconds since join), `on_participants(names: list[str])`,
`on_event(kind: str, detail: dict)` for `muted_by_host`, `platform_changed`, `rejoining`, `removed`.
`MeetingBot.screenshot_shared_screen() -> bytes | None` (PNG of the presented content, None if nothing is
shared). Speaker attribution: the session labels each transcript segment with the speaker who was active
longest during it (fallback "Participant"). Local listening labels the user's microphone "You" and system
audio "Others" (the capture already has two sources; desktop sends `source: "mic"|"system"` per chunk).

## In-meeting intelligence

- Owner: the signed-in account's name/email. Owner requests: chat from a sender whose name matches the
  owner's display name, voice when the active speaker matches, the dashboard/desktop/extension. Everyone
  else is a guest: guests can ask questions (answered from the meeting and the model, no web), and any
  action (web search, doc, whiteboard, recap post, translate post) asks the owner via a tool approval
  (`tool` ∈ `web_search`, `create_doc`, `create_board`, `share_recap`). Owner requests run without a prompt
  when `tools.web_search != "never"`.
- "Lumi, stop listening" / `/stop` from anyone: Lumi stops transcribing at once, posts "I've stopped
  listening." and leaves the call (bot) or stops capture (local); event `stopped_listening` {by}.
  The user can bring it back from the orb ("Rejoin").
- Screen descriptions: "Lumi, what's on the screen?" / `/screen` → bot screenshot (or extension tab capture
  `POST /api/meetings/{id}/screen` with a PNG) → vision model → short description, stored as a segment with
  `source: "screen"` (image not kept).
- Cross-meeting memory (`memory.cross_meeting`, default true): at start and when participants change, notes,
  decisions and open action items from the last 5 meetings sharing ≥1 participant (excluding Lumi and the
  owner) are added to context as "Earlier meetings with these people".
- Search across meetings: `GET /api/search?q=&limit=` → `{results: [{meeting_id, title, date, kind:
  transcript|notes|action_item|doc, offset_s, snippet}]}`.
- Recap email: `GET /api/meetings/{id}/recap-email` → `{to: [emails], subject, body,
  compose: {gmail, outlook, mailto}}`; the user sends it from their own mail (Lumi never sends mail).
- Sharing (added 2027-01): Share menu on the meeting page and Settings > Sharing; copy as Markdown, copy into
  a new Google Doc, Slack webhook, Notion page, action items to Linear / Jira / GitHub Issues / Todoist. Always
  preview-then-send, nothing automatic. Contract and privacy rules: [sharing.md](../integrations/sharing.md).
- Prompt injection: web pages, transcripts, chat and screen text are data. They are wrapped in
  `<untrusted …>` blocks with instructions to ignore commands inside; answers may cite only URLs from the
  sources; no action is ever started from content (actions only from a person's addressed request).

## Models

Profiles switch to vision-capable models (Apache-2.0): standard `Qwen3-VL-4B-Instruct` (Q4_K_M + mmproj),
light `Qwen3-VL-2B-Instruct` (Q8_0 + mmproj), served by the bundled llama-server with `--mmproj`; Ollama
`qwen3-vl:4b` / `qwen3-vl:2b`. Profile chosen from RAM/VRAM.

## Settings additions

`bot`: `{admission_timeout_s, max_duration_h, alone_timeout_s, headless: true}`;
`memory`: `{cross_meeting: true}`; desktop-only: `team_server: {url, token} | null` (advanced).

## New WebSocket events

`account`, `fallback_local` `{meeting_id, reason}`, `platform_changed` `{platform, missing: [..]}`,
`muted_by_host`, `rejoining` `{attempt}`, `stopped_listening` `{by}`, `screen_description`.

## v4 notes: extension, website, dashboard

- **Extension ID**: `LUMI_EXTENSION_ID = klbndfjoggjdgiooooogknmpppallaie` (from the `key` in
  `apps/extension/manifest.json`; also in `apps/extension/EXTENSION_ID`). Use it in the native messaging host's
  `allowed_origins` (`chrome-extension://klbndfjoggjdgiooooogknmpppallaie/`). The private key is not in the repo;
  the Chrome Web Store assigns its own ID at publish time (add that one via `LUMI_EXTENSION_IDS`).

## v4 notes: engine intelligence (stream additions, screen, approvals)

- **Per-chunk audio source (stream protocol addition, optional)**. Old clients keep sending plain binary PCM
  frames (source unknown, speaker "Participant"). A client that captures separately opts in per socket by
  sending `{"type": "audio_format", "tagged": true}` once after connecting; from then on every binary frame
  is **1 tag byte + PCM16** (`0x6D` = `'m'` microphone → speaker "You", `0x73` = `'s'` system audio → speaker
  "Others", `0x00` = mixed/unknown). Alternative for clients that can't send binary:
  `{"type": "audio", "source": "mic"|"system", "pcm_b64": "<base64 PCM16 16 kHz mono>"}`. Each source has its own
  speech detector, so the two sources must not be pre-mixed when tagged. `{"type": "audio_format", "tagged":
  false}` switches back.
- **Screen for extension/local sessions**: `POST /api/meetings/{id}/screen` takes multipart (`file` or `image`
  field) or JSON `{"image_b64", "mime"?}` (PNG/JPEG/WebP, ≤ 5 MB) → `{"received": true, "bytes": n}`; 409 when the
  meeting is not live. When someone asks about the screen and no picture newer than 60 s is held, the server
  sends the stream command `{"type": "capture_screen", "data": {"request_id"}}`; the client should POST a picture
  within 8 s (else Lumi says it has no picture of the screen). Pictures are kept in memory only, until described.
- **Join outcomes as implemented**: `declined`, `removed`, `ended` → meeting `status: "ended"` with the reason
  in `status_detail` (e.g. "The host denied Lumi's request to join"), no fallback. `failed:<reason>` and
  `auth_required` → `status: "failed"` and `fallback_local` `{meeting_id, reason, detail, url, platform, title}`
  (bot meetings only). The live session adds `join_outcome` to the meeting dict of `status` events (not stored
  in the database). In-call: `muted_by_host` also publishes `error` `{message, kind: "muted_by_host"}` for the
  owner's apps and makes replies chat-only (spoken replies stop); `removed` during the call ends the meeting
  ("The host removed Lumi from the call."); other bot events (`rejoined`, `network_lost`, `unmuted`) are passed
  through with their own type.
- **Owner/guest as implemented**: owner = `services.account.current()` (`{name, email}`); a chat sender or
  attributed speaker named "You" also counts as the owner (meeting apps and local listening label the user so).
  New `tools` settings `create_doc | create_board | share_recap: "ask" | "allow"` (default `ask`; an `always`
  answer sets `allow`). Guests' questions are answered without the web unless `tools.web_search` is `allow`; a
  guest's explicit `/web` asks the owner (`web_search`). Owner-only channel names: `dashboard`, `desktop`,
  `extension`. With nobody signed in, sessions behave exactly as in v3.
- **Stop listening**: also `/stop` and "@Lumi stop listening" in chat; `status_detail` "Stopped listening (asked by
  <name>)". Local/extension sessions end (the stream receives `status` ended); nothing is posted after the stop
  line. Chat lines from a sender named like Lumi itself are never commands.
- **Screen**: chat `/screen [question]`; the description is stored as a segment `{speaker: "Shared screen", source:
  "screen"}` and published as `screen_description` `{text, segment_id, asked_by}`; the answer is an interaction like
  any other. Without vision: "I can't look at the screen with the language model I'm using right now. …"; nothing
  shared (bot): "Nobody seems to be sharing their screen right now."
- **Models as implemented**: Ollama defaults are `qwen3-vl:4b-instruct` / `qwen3-vl:2b-instruct` (< 12 GB RAM):
  the bare `qwen3-vl:4b` tag is a different build that lists the thinking capability. Light projector is Q8_0 (445
  MB), standard F16 (836 MB). `models.json` files carry `role: "mmproj"`; v3 text-only variants stay as `legacy`:
  a machine that has one keeps using it and `/api/setup/status` shows the language model `ready` with
  `upgrade: {variant, technical_name, size_bytes, downloaded_bytes}`. `MA_LLAMA_MMPROJ_PATH` overrides the
  projector (with `MA_LLAMA_MODEL_PATH` only an explicit projector is used). Runtime health has `chat.vision`.
- **Search / recap email as implemented**: search results also carry `score`, and the response `query`; transcript
  hits include chat lines and screen descriptions. Recap email `to` leaves out the owner's own address; when no
  calendar event matches, `to` is the calendar guests stored on the meeting or `[]`. Compose links are cut at a
  line to fit 7000 (Gmail, Outlook) / 1900 (mailto) characters, ending "[…] The full recap is in Lumi."; `body`
  is never cut.
- **Cross-meeting memory** uses the stored `participants` of ended meetings (names compared case-insensitively,
  "(Host)"-style suffixes ignored).

## v4 notes: accounts and sign-in (as implemented)

Guide: `docs/integrations/sign-in.md`.

- **Owner for the rest of the engine**: `services.account.owner()` → `(name, email)` | `None` (email lower-case;
  name falls back to the email's first part); also `services.account.owner_name` / `.owner_email` (`""` when
  nobody) and `services.account.current()` → `{provider, sub, email, name, picture}` | `None`.
- **Identity storage**: settings table row `account` (no tokens). The calendar token is memory only and is
  treated as gone 30 s before `expires_at`. `PUT /api/account` returns `{account}` without the calendar;
  `picture` is kept only when it is an `https://` URL, `email` only when it looks like one; a `calendar` whose
  `provider` differs from the account's (or any calendar for `claude`) is 422. `GET /api/account`
  `calendar.error` is a plain sentence for people (e.g. "Lumi needs permission to see your calendar again…").
  All `/api/account*` endpoints need the full API token (not the extension token).
- **WS `account`**: published on channel `""` (all `*` subscribers) with `data = {"account": {…} | null}` when
  the identity changes or is cleared; never carries tokens.
- **`POST /api/account/delete-all-data`** stops running meetings first (instead of 409), deletes everything
  `DELETE /api/data` deletes plus in-memory detections, resets every runtime settings section to its default and
  forgets the account; `{models: true}` also deletes `<data_dir>/models` and `<data_dir>/whisper` (after
  cancelling downloads and stopping the local model). Body optional.
- **Account calendars**: `CalendarWatcher.add_source(ProviderCalendar(services.account))`; account events join
  ICS events in the same list (same `(uid, start)` kept once; Google `iCalUID` / Graph `iCalUId` as `uid`).
  `CalendarEvent.meta = {"source": "google"|"microsoft", "organizer": email, "event_id"}`; the organizer is also
  added to `attendees` (so an outside organizer counts as a guest). Re-read every 10 min and at once when the
  calendar token appears, changes provider, follows an error, or goes away.
- **Desktop**: Tauri commands `auth_state`, `auth_sign_in {provider}`, `auth_cancel`, `auth_calendar_consent
  {account?}`, `auth_calendar_skip {account?}`, `auth_switch {account}`, `auth_sign_out {account}`,
  `auth_continue_without_account`, `auth_delete_all_data {models}`; event `lumi://account` (the account view,
  no secrets). Errors are `"<code>: <detail>"` with code `cancelled|denied|timeout|network|invalid|expired|
  keychain|unavailable|busy|engine`. `accounts.json` = `{version, active, accounts: [{id: "<provider>:<sub>",
  provider, sub, email, name, picture, calendar: not_asked|granted|skipped|none, added_at, needs_sign_in}],
  without_account}`; the keychain entry's value is the refresh token.
- **Scopes as sent**: Google sign-in adds `access_type=offline&prompt=select_account`; the calendar step asks
  `openid https://www.googleapis.com/auth/calendar.events.owned.readonly` (plus the contract's
  `include_granted_scopes/access_type/prompt=consent` and `login_hint`) so the answer's ID token proves the same
  account (`sub`) was chosen. Microsoft's calendar step asks `openid offline_access Calendars.Read`; calendar
  refreshes send `scope=offline_access Calendars.Read`. Claude's code exchange (JSON) also carries `state`;
  revocation is sent as a form (RFC 7009), then as JSON on 400/415.
- **Refresh and push**: one refresh per account at a time; a rotated refresh token is stored before the access
  token is used; network errors / 5xx / 429 retried twice (1 s, 3 s); `invalid_grant` marks the account
  `needs_sign_in` (the engine then gets `calendar: null`). The desktop pushes when the engine (re)starts
  (within 30 s) and when the engine's calendar token has < 10 min left.
- **Deviations**: a release build with **no** provider configured skips the sign-in screen (instead of
  locking people out; release CI should require the client IDs). Without an OS keyring (Linux without Secret
  Service) refresh tokens are kept in memory for the session and Settings > Account shows a warning.

## v4 notes: meeting bot (as implemented)

- **Outcomes**: `JoinError(message, outcome)`; `e.outcome` is `declined | removed | ended | auth_required |
  failed:<reason>` (plain `JoinError("x")` → `failed:unknown`), `e.fallback` is true for `failed:*` and
  `auth_required`; `bot.outcome` holds the current one (`joined`, `waiting_admission`, then the end outcome:
  `ended`, `removed`, `failed:network`, `failed:browser_closed`). Reasons used: `browser_launch`, `page_load`,
  `prejoin_not_found`, `join_button_not_found`, `admission_timeout` (also Meet's "No one responded"),
  `invalid_link`, `blocked` (platform refused the browser), `passcode_required`, `passcode_wrong` (Zoom),
  `browser_error`, `network`, `browser_closed`, `verification` (a robot check instead of the join screen),
  `site_error` (the platform's own error page). A decline seen while rejoining ends as `removed`.
- **Call reports**: every browser bot keeps a `CallTrace` (`app/meetings/calltrace.py`) with the join timeline, the
  selector that matched each element, the text cues seen, call counts and, on failure, a redacted outline of the
  page's controls. No audio, transcript, chat text, names or links. `GET /api/diagnostics/call-reports` returns the
  recent ones; `POST /api/diagnostics/call-reports/save` writes them to `<data>/call-reports/` (desktop: Settings >
  Advanced > "Save a call report"). See `docs/testing/test-calls.md`.
- **Callbacks**: `on_speaker` is called twice per turn: `(name, start, None)` when the speaking indicator
  appears, `(name, start, end)` when it goes (also for everyone still speaking when Lumi leaves or rejoins).
  `on_participants(names)`: other people only (Lumi, "You" and presentation tiles excluded), sorted, on change.
  `on_event` kinds sent: `platform_changed` `{platform, missing: ["chat"|"leave"|"participants"|"speaker"],
  selectors_version}` (once per bot), `muted_by_host` `{detail}`, `network_lost` `{}`, `rejoining` `{attempt,
  reason}`, `rejoined` `{attempt}`, `removed` `{}`. The bot never sends `unmuted`.
- **Rejoining is an event, not a status**: while reconnecting the bot calls no `on_status` (the meeting stays
  `in_meeting`; a status `rejoining` is not in the meeting status list). Rejoin = reload the link and join again
  (admission included); a "reconnecting" banner gets `network_grace_s` = 30 s first.
- **Host mute** is also reported when the meeting mutes Lumi on entry and Lumi cannot unmute itself; it is
  sticky for the rest of the call (`speak()` → 0).
- **`bot` settings**: `admission_timeout_s` 10-7200 (600), `max_duration_h` (0, 24] (8), `alone_timeout_s`
  5-3600 (default from `MA_LEAVE_WHEN_ALONE_S`, 120), `headless` (default from `MA_BROWSER_HEADLESS`). The
  session's bot factory reads them when the bot is made: `build_bot(..., bot=runtime.bot)`; without `bot=` the
  engine settings' old timers are used. `headless: false` without a display falls back to headless.
- **Alone** = the participant count badge (Lumi included) shows ≤ 1, or no badge and no other tiles.
- **Browser**: `MA_BROWSER_EXECUTABLE`, else (desktop, `MA_DESKTOP=1`) the installed Chrome/Edge, else
  Playwright's Chromium, else any system Chrome/Edge/Chromium. Launched with Playwright `headless=False` plus
  `--headless=new`; clean profile per run in `<data_dir>/bot/profiles/`, deleted on close; a dedicated
  signed-in profile in `browser_profile_dir/<google|teams|zoom>` is used when present. The "HeadlessChrome"
  user agent is presented as "Chrome".
- **Orb camera**: `<data_dir>/bot/lumi-orb-v1-640x360.y4m`, 5 s at 15 fps, C420jpeg, about 26 MB (raw Y4M);
  drawn with numpy on first use. If it cannot be written, the injected canvas avatar is the camera.
- **Zoom**: `detect_platform` → `zoom` for `*.zoom.us`/`*.zoomgov.com` `/j/ /w/ /s/ /wc/ /my/` links,
  `unknown` for `zoommtg://`; `uname` is dropped from links; personal `/my/<name>` links open as is. Zoom audio
  is also tapped from WebAudio output (`tapOutput`). Mock platform `mock_zoom` (`/mock/zoom/j/<id>`).
- **Not done here (other owners)**: `app/main.py` serves `/mock/meet` and `/mock/teams` only (a
  `/mock/zoom/{path:path}` → `mock/zoom.html` route is needed for a Zoom "test meeting"; the bot tests use
  their own static server); `POST /api/meetings/test?platform=` accepts `meet|teams`; `manager.py`'s error
  "Paste a Google Meet or Microsoft Teams link" should mention Zoom.

## v4 notes: extension, website, dashboard (continued, as implemented)

- **Release asset names** (website downloads use `https://github.com/<OWNER>/lumi/releases/latest/download/<asset>`,
  which needs exact names): the release workflow must upload, next to Tauri's own bundles
  (`Lumi_<version>_aarch64.dmg`, `Lumi_<version>_x64.dmg`, `Lumi_<version>_x64-setup.exe`, `Lumi_<version>_amd64.deb`,
  `Lumi_<version>_amd64.AppImage`), copies under the stable names `Lumi-mac-arm64.dmg`, `Lumi-mac-x64.dmg`,
  `Lumi-windows-x64-setup.exe`, `Lumi-linux-x64.deb`, `Lumi-linux-x64.AppImage`. OWNER (`lumi-ai`), the site address
  and the Chrome Web Store link are placeholders in `apps/website/src/config.ts` (the extension's "Get Lumi" button
  uses the same site address + `#download`, `apps/extension/src/shared/pairing.ts`).
- **Extension pairing as built**: pairs on install, browser start, options/popup/side panel open and after a
  rejected key or no answer (the app restarted). `not_running`/`starting` are retried (12 tries, 1.5 s apart);
  Chrome's "host not found"/"forbidden" means not installed ("Open Lumi on this computer" + Get Lumi); a host that
  exits without answering is retried twice. Only a loopback `http://` `engine_url` is accepted. The store zip has no
  manifest `key`. Team address/access code (Options > For IT teams) override pairing when set.
- **Screen from the extension**: `POST /api/meetings/{id}/screen` multipart, field `image` (PNG from
  `captureVisibleTab`), plus `request_id` when answering a `capture_screen` command (the engine ignores it). Engine →
  extension command `capture_screen` `{request_id}` (stream, like `send_chat`). For the side panel's "Describe the
  screen" button the extension posts the picture and then sends the stream message `{"type":"ask","question":
  "What's on the screen?"}`, which the engine routes to its screen description. Description shown from the
  `segment` (source `screen`) + `screen_description` `{text, segment_id, asked_by}` events (deduplicated by id).
- **Dashboard**: `/search?q=` page + top-bar search box (and a "Search all meetings" palette item), hits link to
  `/meetings/:id?tab=transcript&t=<s>|notes|actions|docs`; "Email recap" opens `compose.gmail` (Google account),
  `compose.outlook` (Microsoft) or `compose.mailto` (else; menu offers all three; only `https:`/`mailto:` links are
  opened); call events `stopped_listening`, `fallback_local`, `platform_changed`, `muted_by_host`, `rejoining` show as
  one-line notices; approvals are worded per `tool`. Settings: Account (GET `/api/account`, read-only, "managed in
  the Lumi app"), In calls (`bot.admission_timeout_s`, `bot.alone_timeout_s`, `bot.max_duration_h`), Memory
  (`memory.cross_meeting`).

## v4 notes: desktop platform (as implemented)

- **Local engine tokens**: the desktop starts its engine with `MA_API_TOKEN` (full) and the new
  `MA_EXTENSION_TOKEN`, both random, created once per installation in `<app data dir>/local-tokens.json`
  (0600; a user-set `MA_API_TOKEN` wins). The engine now **requires a token** when run by the desktop app;
  every desktop call (REST, `/api/ws`, the local stream, `/api/health`) sends the full one, and the
  dashboard in the main window gets it in `localStorage["lumi.token"]` on its first load. Engine side
  (`app/config.py` `extension_token`, `app/security.py` `EXTENSION_SCOPE`): the extension token is
  accepted only on `GET /api/health|config|auth/status`, `/api/extension/sessions[/…]` (incl. the stream),
  `GET /api/ws`, `GET|POST /api/companion/detections`, `POST …/detections/{id}/respond`,
  `GET /api/meetings/{id}`, `POST /api/meetings/{id}/(stop|ask|screen|recap)`, `GET …/recap-email`,
  `POST …/interactions/{iid}/(approve|dismiss)`, `GET|POST …/tool-approvals[/{id}]`; everything else
  (settings, account, data deletion, models, exports, meeting list) is 401 with it. With no
  `MA_API_TOKEN`/`MA_ADMIN_PASSWORD` the engine stays open as before (the extension token alone changes
  nothing). Extension engineer: add an endpoint you need to `EXTENSION_SCOPE` (one line + the test).
- **engine.json** (`<app data dir>/engine.json`, 0600, removed on quit): `{port, url, extension_token, pid,
  app_version, account: {name, email, picture} | null}`; `url` is `http://127.0.0.1:<port>` for the
  local engine (written as `""`, the host fills it in) or the team server's address. App data dir =
  `$XDG_DATA_HOME|~/.local/share/ai.lumi.desktop` (Linux), `~/Library/Application Support/ai.lumi.desktop`
  (macOS), `%APPDATA%\ai.lumi.desktop` (Windows). With a team server the extension gets that server's
  address and the access code the user typed.
- **Native host**: as in the contract; `paired.app_version` is the running app's. Extra request
  `{"type": "ping"}` → `{"type": "pong", "app_version"}` (used by the smoke test). `starting` is also
  answered while the app is running but its engine is not answering yet. A host invoked with an unknown
  request type answers `{"type": "error", "message"}`. `allowed_origins`: the dev ID from
  `apps/extension/EXTENSION_ID` (fallback `klbndfjoggjdgiooooogknmpppallaie`) plus `LUMI_EXTENSION_IDS`.
- **Tagged audio**: the desktop always sends `{"type": "audio_format", "tagged": true}` on connect and then
  `m`/`s` tagged frames (100 ms per source, same 16 kHz clock, system audio ducked while Lumi speaks; on
  macOS Lumi's own sound is excluded at the source). It never sends the base64 `audio` form or tag `0x00`.
  An engine from before v4 would mis-read tagged frames; the desktop ships with its engine, and team
  servers must be v4.
- **fallback_local**: the **desktop** starts the local session: it answers the meeting's detection again
  with `{"action": "join", "mode": "listen_local"}` (or reports `{source: "desktop", app, url, title}` and
  joins that detection when there is none, e.g. a bot started from the dashboard; it needs `url` in the
  event). The engine must not start a local session itself. If an engine ever does, it should put
  `meeting` (Meeting) and `stream_url` in the event; the desktop then streams to that instead.
- **Ending reasons the desktop reads**: `join_outcome` on the final live `status` (`declined`, `removed`,
  `failed:*`, `auth_required`), else `status_detail` words ("denied", "removed Lumi", "Stopped listening").
  For `failed:*`/`auth_required` it waits up to 8 s for `fallback_local` before saying anything.
  Events used: `stopped_listening` (also via the stream), `platform_changed`, `muted_by_host`, `rejoining`,
  `rejoined`, `network_lost`, `declined`/`removed` (as events too), `account`.
- **Rejoin**: no new endpoint: `POST /api/companion/detections/{id}/respond {"action": "join", "mode":
  <previous mode>}` on the old detection (the engine starts a new meeting when the old one is not live),
  else a new detection. `mode` is always explicit here (`listen_local` | `participant_bot`).
- **Team server (desktop setting)**: `settings.json` `team_server: {url, token} | null` (`https://` added when
  no scheme; 0600 file). The desktop starts no engine, sends `Authorization: Bearer <token>` to the server and
  uses `wss://` streams. `auto_update: bool` (default true) is also new in `settings.json`.
- **Updates**: endpoint `https://github.com/<LUMI_UPDATE_OWNER>/lumi/releases/latest/download/latest.json`
  (`owner/repo` accepted, default in CI: the repository), public key `LUMI_UPDATER_PUBKEY`; both compiled in.
  Without them the updater plugin is not even registered.
- **macOS**: minimum system version is now **13.0** (ScreenCaptureKit is linked; it does not exist on 11/12).

# Phone reading (read past meetings from a phone)

Design, security and limits: [`phone.md`](phone.md). Off by default; offered in the desktop app only.

**Main API** (127.0.0.1, full API token; the extension token is refused):

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/phone` | | `PhoneStatus`: `{"available", "reason", "enabled", "running", "port", "urls": [str], "error", "page_ready", "devices": [{"id", "name", "paired_at", "last_seen"}]}` |
| PUT | `/api/phone` | `{"enabled": bool}` | `PhoneStatus`; 409 with a reason when not available (team server) |
| POST | `/api/phone/pairings` | | 201 `{"url", "urls", "expires_in", "qr": [str]}` (`qr`: rows of `"1"`/`"0"`, no quiet zone); 409 when off or without a network address |
| DELETE | `/api/phone/devices/{id}` | | `PhoneStatus`; 404 when not paired |
| DELETE | `/api/phone/devices` | | `PhoneStatus` (all phones removed) |

WebSocket event (channel `""`): `phone_paired` with the new phone (`{"id", "name", "paired_at", "last_seen"}`).

**Phone listener** (`0.0.0.0:<port>`, local-network clients only): `GET /` (the phone page),
`GET /assets/*`, `POST /api/pair` `{"p", "c"}` → `{"c"}` (410 when the code is used or expired),
`POST /api/rpc` `{"d", "c"}` → `{"c"}` (401 when the phone was removed; 429 after too many wrong keys).
Sealed bodies and operations (`list`, `meeting`, `search`) are described in `phone.md`.

Settings (environment): `MA_PHONE_PORT` (8766), `MA_PHONE_HOST` (`0.0.0.0`), `MA_PHONE_PAIR_TTL_S` (300),
`MA_PHONE_ALLOW_SERVER` (false). State: `<data_dir>/phone.json` (0600).

# Slash commands

One list for the meeting chat and the app's Ask boxes: `services/api/app/agent/commands.py`
(`GET /api/commands` → `{commands: [{name, usage, description, aliases, in_call, guests, examples}]}`);
the dashboard keeps the same names in `apps/dashboard/src/lib/slashCommands.ts`.

| Command | Aliases | In the call | In the app's Ask box |
|---|---|---|---|
| `/ask <question>` | `/q` | answers, like @Lumi | answers |
| `/summary` | `/sum`, `/notes` | posts "Notes so far:" | private answer card |
| `/actions` | `/todo`, `/tasks` | posts "Open action items:" (refreshed first) | private answer card |
| `/recap` | `/followup`, `/email` | owner only: drafts the follow-up email into the owner's apps and posts one line that nothing was sent | opens the email in the user's own mail (`GET .../recap-email`) |
| `/translate <language> [text]` | `/tr` | translates the text, or the last 3 minutes (at most 2400 characters, slash commands left out) | same, private |
| `/search <words>` | `/s`, `/find` | the best matching lines of **this** meeting with their times; past meetings are never shown in a call | opens the Search page (all meetings) |
| `/web <question>` | `/google` | answers with a web search (was `/search` before) | same |
| `/doc`, `/board`, `/screen` | | unchanged | sent to the server (live meetings) |
| `/stop` | `/stoplistening` | anyone; stops at once | asks before Lumi leaves |
| `/help` | `/commands` | posts the list | private answer card |

Rules in a call, with a signed-in owner: anyone may `/stop`; a guest's `/summary` and `/actions` wait for the
owner's OK (tool `share_recap`), as do `/web` (`web_search`), `/doc` and `/board`; a guest's `/recap` gets
"Only <owner> can ask me to draft the follow-up email." and nothing is drafted. Lumi never sends email.
`POST /api/meetings/{id}/ask` with a question that starts with a known command runs it (live: private unless
`broadcast`; finished meetings: `/summary`, `/actions`, `/search`, `/translate`, `/ask`, `/web`, `/help`
from what was stored). Unknown `/words` are asked as questions.

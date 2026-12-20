# OpenMeet Assistant

A self-hosted, fully open-source AI participant for **Google Meet** and **Microsoft Teams**.
It joins your call like a person, transcribes it live, answers when someone says
**"Hey Nova, …"**, searches the web through your own SearXNG instance, reads the pages and replies by
voice and in the meeting chat **with clickable sources**. Afterwards you get the transcript, minutes and
action items.

No OpenAI, Gemini, Anthropic or any other paid AI API: the language model runs in **Ollama**, speech
recognition in **faster-whisper**, the voice is **Piper**, search is **SearXNG**, and the browser is
**Chromium** driven by **Playwright**. Code is Apache-2.0; every default model is under a license that
allows redistribution (see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)).

![Live meeting view](docs/screenshots/meeting.png)

## What it does

- **Joins meetings as a participant**: paste a Meet or Teams link; the bot asks to join with its own
  name and an avatar camera, waits to be admitted, and leaves when the call ends or everyone else has left.
- **Listens in real time**: captures every remote participant's audio inside the browser and transcribes
  it with Whisper (99 languages, auto-detected).
- **Responds when addressed**: "Hey Nova, …", "Nova, …" or "… what do you think, Nova?", tolerant of
  misheard names. A bare "Hey Nova" waits for the question; follow-ups right after an answer need no
  wake word. Mentions like "Nova is a nice name" are ignored.
- **Searches and reads the web**: the agent decides when a question needs current information, queries
  SearXNG, reads the top pages and answers with numbered citations.
- **Speaks and chats**: a short spoken answer through the bot's microphone, and the full answer with
  source links in the meeting chat.
- **Chat commands**: `@Nova question`, `/search query`, `/summary`, `/translate es text`, `/help`.
- **Translates**: live translation of every transcript line into a chosen language (optionally posted
  to chat), or on request ("Nova, translate that into Hindi").
- **Remembers the meeting**: rolling notes plus recent transcript give the assistant context;
  "summarize the meeting so far" works mid-call, and you can ask questions about past meetings.
- **Transcripts and minutes**: summary, key points, decisions, action items with owners, open
  questions; export to Markdown, text, SRT subtitles or JSON.
- **Dashboard**: live transcript over WebSocket, answers with sources, private "ask" box, playground
  for search/translation/voice, and a system page that checks every component.
- **Test room**: a built-in Meet-style and Teams-style mock meeting that runs the entire pipeline
  (real browser, real audio path) without a real call.

## Quick start (Docker)

Requirements: Docker with Compose, about **8 GB RAM** (16 GB recommended), 4+ CPU cores and ~10 GB of
disk for models. An NVIDIA GPU makes answers and transcription much faster but is optional.

```bash
cp .env.example .env          # optional: set MA_API_TOKEN and SEARXNG_SECRET
docker compose up -d --build  # first start downloads the LLM (~2.5 GB), a Piper voice and Whisper
open http://localhost:8000
```

With an NVIDIA GPU: `docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --build`
(switches Whisper to `large-v3` on CUDA).

Then:

1. Open **System** and wait until every row is green (the model pull runs in the `ollama-pull` job:
   `docker compose logs -f ollama-pull`).
2. Click **Meet-style** under "No meeting handy?" to try the test room. Use "Test room controls" to make
   a pretend participant say "Hey Nova, what is the latest version of Python?".
3. Paste a real Google Meet link and press **Join meeting**. In Meet, admit the bot ("Nova") from the
   waiting room.

## Using it in a meeting

| In the meeting | What happens |
|---|---|
| "Hey Nova, who won the 2024 Booker Prize?" | Searches, answers out loud, posts the answer with sources in chat |
| "Hey Nova" … (pause) … "what's on the agenda?" | Says "Yes?" and takes the next sentence as the question |
| "Nova, summarize the meeting so far" | Spoken recap from its notes |
| "Nova, translate that into Spanish" | Translates the previous sentence |
| Chat: `@Nova what is RAG?` | Answers in chat |
| Chat: `/search ollama release notes` | Always searches the web |
| Chat: `/summary` · `/translate hi Good morning` · `/help` | Recap · translation · usage |

The bot posts a short greeting with these instructions when it joins, and its camera shows
"Nova (AI assistant)" so everyone knows an AI is listening. **Tell participants that the meeting is
transcribed; recording and transcription consent laws vary by country and state.**

## Configuration

All settings are environment variables with the `MA_` prefix (see `backend/app/config.py`).

| Variable | Default | Meaning |
|---|---|---|
| `MA_OLLAMA_MODEL` | `qwen3:4b` | Any Ollama model. `qwen3:8b` or `qwen3:14b` answer better on a GPU; `qwen3:1.7b` for small machines |
| `MA_OLLAMA_URL` | `http://localhost:11434` | Ollama server |
| `MA_SEARXNG_URL` | `http://localhost:8080` | SearXNG with the `json` format enabled |
| `MA_WHISPER_MODEL` | `small` | `tiny`, `base`, `small`, `medium`, `large-v3`, `distil-large-v3` or a local path |
| `MA_WHISPER_DEVICE` / `MA_WHISPER_COMPUTE_TYPE` | `auto` / `int8` | `cuda` + `float16` on a GPU |
| `MA_PIPER_VOICE` | `/models/piper/en_US-ljspeech-medium.onnx` | Any [Piper voice](https://github.com/rhasspy/piper/blob/master/VOICES.md); check its model card license |
| `MA_TTS_BACKEND` | `piper` | `piper`, `espeak` (robotic, tiny) or `fake` |
| `MA_DEFAULT_BOT_NAME` | `Nova` | The wake word and display name (can be changed per meeting) |
| `MA_API_TOKEN` | empty | Require `Authorization: Bearer <token>` for the API and dashboard |
| `MA_MAX_CONCURRENT_BOTS` | `4` | Browsers running at once |
| `MA_JOIN_TIMEOUT_S` | `300` | How long to wait in the lobby |
| `MA_LEAVE_WHEN_ALONE_S` | `120` | Leave after being alone this long |
| `MA_VAD_THRESHOLD_DB`, `MA_VAD_SILENCE_MS` | `-42`, `700` | Speech detection sensitivity and end-of-utterance pause |
| `MA_LLM_BACKEND`, `MA_STT_BACKEND` | `ollama`, `faster-whisper` | `fake` runs the app without any model (demo and tests) |

## Joining as a signed-in account (recommended for Google Meet)

Guests can only join meetings that allow people outside the organization, and Google sometimes refuses
anonymous automated browsers. Signing the bot in to a **dedicated** Google account (never a personal one)
makes joining much more reliable:

```bash
# on a machine with a display (or the container with an X server forwarded)
cd backend && python -m app.tools.login google    # sign in, then close the window
```

The browser profile is saved in `MA_BROWSER_PROFILE_DIR/google` (`/data/browser-profiles/google` in
Docker) and reused for every Google Meet. `teams` works the same way.

## Platform limitations (please read)

This project automates the regular web apps of Meet and Teams with a real browser, the same approach as
other open-source meeting bots. That has consequences:

- **Terms of service.** Automated access may conflict with Google's or Microsoft's terms, and a
  workspace admin may forbid bots. Use it in meetings you own or where the host agrees, with a dedicated
  bot account.
- **UI changes break it.** The drivers depend on button labels and page structure (selectors are kept
  in one place in `backend/app/meetings/google_meet.py` and `teams.py`, with fallbacks). When Google or
  Microsoft change their UI, these need updating. The bot forces Meet's English UI (`hl=en`).
- **Admission.** A host must admit the bot unless the meeting lets guests in directly. Meetings that
  are restricted to the organization or need sign-in need a signed-in bot account in that organization.
- **Bot detection.** Google may show "You can't join this video call" to automated browsers. Running
  headed Chromium on Xvfb (the Docker default) and a signed-in account helps; nothing guarantees it.
- **Speaker names.** Meet and Teams mix participants' audio into a few streams, so transcript lines are
  labelled "Participant" rather than by person. Chat messages carry real names. Diarization or reading
  the platforms' live captions are possible future improvements.
- **Teams** support is **experimental**: anonymous join must be allowed by the organizer's tenant,
  guest chat can be disabled, and the web client changes often. It is tested only against the bundled
  Teams-style test room.
- **Official alternatives.** Microsoft's supported route is a *calling bot* built on the Graph Cloud
  Communications API with application-hosted media. It is reliable and policy-compliant, but needs an
  Azure AD app registration and tenant admin consent, a Windows Server host and the .NET media SDK, so
  it is not fully self-hosted. Google offers the **Meet Media API** (developer preview; every participant's
  organization must be enrolled), the **Meet REST API** for post-meeting transcripts and recordings
  (Workspace editions only), and **Meet add-ons**. None of them lets an independent bot speak in a
  meeting today, which is why this project uses the browser.

## Development

```bash
make setup                 # venv, Python deps, Chromium, web deps
make dev                   # API on :8000 in demo mode (no models) + Vite dev server on :5173
make test                  # all tests, including real-browser end-to-end tests
```

Demo mode (`MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake`) runs the whole app, including
test meetings, with stand-in models so you can work on the UI and bots without downloading anything.
To use real models outside Docker, run Ollama and SearXNG (`docker compose up -d ollama searxng`
and map their ports), and install the Piper binary and a voice.

Project layout:

```
backend/app/
  agent/       routing, search + reading, answers with citations, memory, wake-word detection, prompts
  llm/         Ollama client (and a fake for tests)
  search/      SearXNG client, page reader with SSRF protection
  speech/      VAD segmenter, faster-whisper STT, Piper/espeak TTS, audio helpers
  meetings/    Playwright bot base, Google Meet and Teams drivers, inject.js, mock meetings
  services/    meeting session pipeline, session manager, event bus
  api/         REST + WebSocket API
frontend/src/  React dashboard (Vite, Tailwind)
deploy/        SearXNG configuration
```

## Security notes

- Set `MA_API_TOKEN` whenever the port is reachable by anyone but you; meeting transcripts are sensitive.
- Only the app port is published; Ollama and SearXNG stay on the internal Docker network.
- The page reader refuses URLs that resolve to private, loopback or link-local addresses, so search
  results cannot be used to reach internal services.
- Data stays on your server: SQLite in the `app-data` volume, models in `models` and `ollama`.

## License

Apache-2.0. Third-party components and model licenses: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
OpenMeet Assistant is an independent project, not affiliated with Botato, Google or Microsoft.

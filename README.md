# MeetMind AI

**The meeting assistant that runs on your own machine.** MeetMind AI listens to your Google Meet,
transcribes it live, answers when someone says *"Hey Nova"* with web sources you can click, and writes the
minutes. The language model, speech recognition, speech synthesis and web search all run on hardware you
control. No OpenAI, Gemini, Anthropic or any paid AI API. Apache-2.0.

| | |
|---|---|
| ![Website](apps/website/screenshots/desktop-dark-hero.png) | ![Dashboard live meeting](apps/dashboard/screenshots/live-meeting-demo-dark.png) |

## What's in the box
| Component | Path | What it is |
|---|---|---|
| Website | `apps/website` | Marketing site with an interactive demo (clearly labelled simulated; optional live mode against your server) |
| Dashboard | `apps/dashboard` | Overview, meetings, live meeting with suggestions and citations, transcripts, summaries, search history, sources, agent activity, settings, system health |
| Chrome extension | `apps/extension` | **Mode A** for Google Meet: consent-gated tab-audio capture, live transcript and answers in a side panel, chat assistance, optional voice |
| API | `services/api` | FastAPI + WebSockets: agents, Whisper, Silero VAD, Piper, SearXNG research, PostgreSQL/pgvector memory, Valkey cache, meeting bots |
| Participant bot | `services/api/app/meetings` | **Mode B** (experimental): a dedicated Chromium joins Meet/Teams, waits for admission, identifies as an AI assistant |
| Desktop | `apps/desktop` | Tauri app: tray, bundled backend sidecar, Ollama management, audio devices; release workflow for macOS and Windows |
| Infrastructure | `infrastructure`, `docker-compose.yml` | Postgres+pgvector, Valkey, Ollama, SearXNG, Caddy (HTTPS) |

Defaults: **Qwen3 4B** (Apache-2.0) via Ollama, **nomic-embed-text** (Apache-2.0), **faster-whisper small**
(MIT), **Silero VAD** (MIT), **Piper en_US-ljspeech-medium** (public-domain dataset), **SearXNG** (AGPL,
separate service). Full inventories: `docs/licensing/`.

## Quick start
```bash
cp .env.example .env     # set MA_ADMIN_PASSWORD and MA_API_TOKEN
docker compose up -d     # dashboard + API http://localhost:8000, website http://localhost:3000
```
Requirements: Docker, 8 GB RAM (16 GB recommended), ~10 GB disk for models; NVIDIA GPU optional
(`-f infrastructure/docker/gpu.yml`). Try everything without downloading models:
`make smoke` (stand-in AI). Production with HTTPS, backups and the Ubuntu-based image variant:
`docs/deployment.md`.

### Use it in Google Meet
- **Extension (recommended):** `cd apps/extension && npm ci && npm run build`, load `apps/extension/dist`
  unpacked in Chrome, set the backend URL and API token in its options, join a Meet, tick the consent
  box and press Start. Answers appear in the side panel; with "suggest" you approve before anything is
  posted. See `docs/integrations/google-meet-extension.md`.
- **Participant bot (experimental):** paste a Meet link in the dashboard; admit "Nova" from the waiting
  room. See `docs/integrations/google-meet-bot.md` for the honest assessment.
- **Test room:** dashboard, "Open test room" runs the whole pipeline in a bundled Meet-style page.

In a meeting: *"Hey Nova, …"*, or chat `@Nova question`, `/search`, `/summary`, `/translate es text`, `/help`.
Response policies: answer automatically, suggest for approval, or never interrupt.

## Platform limitations
- Google offers no general API for an autonomous bot that listens and speaks in Meet; the participant bot
  uses browser automation, which may conflict with platform terms, can break when the UI changes and
  always needs host admission. The extension is not a participant.
- Teams: experimental browser-automation guest join only; the supported Graph calling-bot route needs a
  Microsoft tenant, admin consent and Windows hosting (`docs/integrations/teams.md`).
- Desktop installers for macOS and Windows are produced by CI (`.github/workflows/desktop-release.yml`)
  and have not been run on those systems yet.
- Status of every feature, what was tested and what wasn't: **[PROJECT_STATUS.md](PROJECT_STATUS.md)**.

## Development
```bash
make setup         # Python venv, JS deps, Chromium
make dev           # API with stand-in models on :8000 + dashboard on :5173
make test          # API (148), website, dashboard, extension, desktop tests
make smoke && make test-integration   # Docker stack + cross-component tests
```
Architecture: `docs/architecture/overview.md`; contract: `docs/architecture/interfaces.md`;
API reference: `docs/architecture/api.md`. Contributing: `CONTRIBUTING.md`. Security: `SECURITY.md`.

MeetMind AI is an independent project, not affiliated with Google, Microsoft or Botato.

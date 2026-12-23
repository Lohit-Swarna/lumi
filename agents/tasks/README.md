# Workstream briefs (summaries)

- **backend**: implement every contract endpoint; Postgres (pg8000) + pgvector, Redis/Valkey cache,
  Alembic migrations, response policies auto/suggest/silent, extension stream bridge, specialist agents
  with activity logging, ranked and cached research with grounded citations, semantic memory, Silero VAD,
  models API, auth, retention, JSON logs. Status: done, 148 tests.
- **website**: premium dark-first single page with 12 sections and a labelled simulated demo plus an
  optional live mode against a local server. Status: done, 21 tests.
- **extension**: MV3 extension for Google Meet: consent-gated tab capture through an offscreen
  document, PCM16 streaming, side panel with suggestions and sources, chat reading/posting, optional
  speak-into-call. Status: done, 52 unit tests + 21 integration steps; not loaded in a real Chrome here.
- **dashboard**: dark-first redesign with 11 pages, command palette, demo-data mode. Status: done, 26 tests.
- **desktop**: Tauri v2 shell, tray, PyInstaller backend sidecar, Ollama management, audio devices,
  release workflow for macOS/Windows/Linux. Status: Linux built and run; macOS/Windows only via CI.

Full briefs were given to the workstreams at the start of the milestone; see PROJECT_STATUS.md for
the current state.

## v2 (Lumi desktop companion)
- **runtime**: companion policy and detections API, calendar watcher, llama.cpp runtime, first-run model
  setup, built-in search, desktop defaults. Done, 255 tests + real llama.cpp test.
- **desktop**: one-download Tauri app, onboarding, companion orb, "Can I join in?", detection, local
  capture, tray, packaging. Linux verified; macOS/Windows written only.
- **website**: rebuilt around the download, no technology names. Done, 27 tests.
- **rebrand**: dashboard and extension renamed to Lumi with join permissions and prompts. Done, 52/62 tests.

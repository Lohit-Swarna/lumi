# MeetMind AI desktop (Tauri v2)

Tray app that runs MeetMind AI on a laptop: it starts the bundled backend (a PyInstaller build of
`services/api`), finds or starts Ollama, checks both every 10 s, and shows the dashboard served by
the backend in its own window. Full documentation: [docs/integrations/desktop.md](../../docs/integrations/desktop.md).

```
src/                 shell UI (vanilla TypeScript): status, models, settings; state.ts + tests
src-tauri/src/       Rust: lib.rs (app, health loop), commands.rs, tray.rs, sidecar.rs (supervisor),
                     health.rs, ollama.rs, docker.rs, audio.rs (cpal), settings.rs (settings.json)
src-tauri/binaries/  meetmind-api-<target-triple>  (built by scripts/build-sidecar.*, not committed)
src-tauri/resources/dashboard/  copy of apps/dashboard/dist (scripts/prepare-resources.mjs)
sidecar/             entry.py (uvicorn launcher + orphan watchdog), PyInstaller hook, PyAV stub,
                     smoke_test.py
scripts/             build-sidecar.sh / .ps1, prepare-resources.mjs, mock_ollama.py
ci/                  desktop-release.yml (GitHub Actions; move to .github/workflows/)
screenshots/         shell and dashboard captured under Xvfb on Linux
```

## Build

```bash
(cd ../dashboard && npm ci && npm run build)
npm ci
bash scripts/build-sidecar.sh          # Windows: powershell -File scripts\build-sidecar.ps1
npm test && (cd src-tauri && cargo test)
NO_STRIP=true npm run tauri build      # add APPIMAGE_EXTRACT_AND_RUN=1 without FUSE
```

Try it without models: `MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake meetmind-ai`
(the sidecar inherits `MA_*` variables). `python scripts/mock_ollama.py` fakes Ollama's
`/api/tags` and `/api/pull`.

Verified on Linux only (see the docs for what was and was not run). macOS and Windows builds are
configured (`Info.plist` with `NSMicrophoneUsageDescription`, `entitlements.plist`, MSI/NSIS) and
built by the CI workflow, but were not built or run here.

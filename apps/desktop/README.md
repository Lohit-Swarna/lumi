# Lumi desktop (Tauri v2)

Lumi as a one-download desktop app: install it like any other app, and a small glowing orb sits on
the edge of the screen. When a meeting starts it asks "Hey, can I join in?", then listens on this
computer, takes notes and answers questions with sources. No Docker, no Python, no terminal: the
app runs its engine (`lumi-api`) and the language model runtime (`llama-server`) itself and
downloads the models on first launch. Full documentation:
[docs/integrations/desktop.md](../../docs/integrations/desktop.md).

```
index.html, src/main.ts        main window: status + settings (General, Joining, Audio, Setup,
                               Advanced, About); "Open Lumi" shows the dashboard served by the engine
onboarding.html, src/onboarding.ts   first launch in three screens: sign in (+ calendar), "Get ready"
                               (privacy, Standard/Light preselected, download starts), "Almost done"
                               (microphone, when to join, launch at login); download details on click
companion.html, src/companion.ts     the orb window: idle / bubble / toast / panel
src/lib/                       pure UI logic (prompt countdown, policy mapping, setup reducer, ...)
                               + tests (ui.test.ts), the mascot (mascot.ts/.css), shared CSS
src-tauri/src/
  lib.rs, commands.rs, tray.rs, settings.rs, api.rs, events.rs (backend WS), notify.rs
  companion/   state, prompt/join/leave, window modes and edge snapping (layout.rs)
  detect/      meeting detection: processes (sysinfo), microphone users (pactl / registry /
               CoreAudio), window titles (X11 / EnumWindows / CGWindowList), debouncing
  capture/     listen on this computer: mic + system audio, resampling to 16 kHz, one tagged
               stream per source (v4), WebSocket stream with reconnect, playback of spoken answers
  sidecar.rs   engine supervisor (MA_DESKTOP=1, bundled llama-server / Piper paths)
  engine_link.rs  v4: local engine tokens, engine.json for the browser extension
  nmhost.rs    v4: Chrome/Edge/Brave native messaging host (manifests + host mode in main.rs)
  updater.rs   v4: auto-updates from GitHub Releases (release builds with an update key)
  capture/sck.rs  v4: macOS system audio through ScreenCaptureKit
src-tauri/tests/linux_real.rs  real detection + capture tests (Xvfb, PulseAudio, espeak-ng)
scripts/   smoke-test.py (built app: native host + headless start), set-version.mjs (CI),
           build-sidecar.sh/.ps1 (engine), fetch-llama-server.sh/.ps1 (model runtime),
           fetch-piper.sh/.ps1 (voice), prepare-resources.mjs, linux-real-tests.sh,
           mock_backend.py (engine mock for UI work and tests)
icons-src/ SVG sources of the tray icons (light/dark/recording/paused, macOS template)
screenshots/  the app captured under Xvfb on Linux
```

## Build

```bash
(cd ../dashboard && npm ci && npm run build)
npm ci
bash scripts/build-sidecar.sh            # engine -> src-tauri/binaries/lumi-api-<target>
bash scripts/fetch-llama-server.sh       # model runtime -> binaries/llama-server-<target> + llama-libs
bash scripts/fetch-piper.sh              # voice (Linux, Windows) -> binaries/piper-<target>
npm test && npm run typecheck && (cd src-tauri && cargo test)
bash scripts/linux-real-tests.sh         # Linux: real detection + capture tests
# Linux bundles: linuxdeploy must find the runtime libraries for the AppImage
T=x86_64-unknown-linux-gnu
NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 \
  LD_LIBRARY_PATH=$PWD/src-tauri/binaries/llama-libs-$T:$PWD/src-tauri/binaries/piper-$T \
  npx tauri build --bundles deb,appimage
```
Windows: `scripts\build-sidecar.ps1`, `scripts\fetch-llama-server.ps1`, `scripts\fetch-piper.ps1`,
then `npx tauri build`. macOS: the `.sh` scripts (Piper is skipped there).

## Develop without models

```bash
python scripts/mock_backend.py --port 8765          # needs: pip install fastapi "uvicorn[standard]"
echo '{"backend_mode":"external","external_backend_url":"http://127.0.0.1:8765"}' \
  > ~/.config/ai.lumi.desktop/settings.json          # Linux path; see the docs for macOS/Windows
npm run tauri dev
curl -X POST localhost:8765/mock/detect -H 'content-type: application/json' \
  -d '{"app":"google_meet","title":"Weekly sync"}'   # shows "Hey, can I join in?"
```
Or run the real engine with fake AI: `MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake lumi`.
The pages can also be previewed in a browser: `npm run dev`, then
`/companion.html?demo=prompt|panel|toast` or `/onboarding.html?step=download`.

Verified on Linux (x86_64) only; macOS and Windows builds are configured and type-checked
(Windows: `cargo check --target x86_64-pc-windows-msvc`; macOS: the platform modules) but were
not built or run here. See "What was verified" in the docs.

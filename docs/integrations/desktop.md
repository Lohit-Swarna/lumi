# MeetMind AI desktop app

The desktop app (`apps/desktop`, Tauri v2) puts MeetMind AI on a laptop without Docker or a Python
install: it bundles the backend as a single executable, manages Ollama, lives in the system tray
and shows the dashboard in its own window.

## Architecture

```
+------------------------------- MeetMind AI (Tauri v2, Rust) --------------------------------+
|                                                                                              |
|  Main window (WebView)                         Tray: Open MeetMind | Backend: running ·      |
|   1. bundled shell (dist/, vanilla TS)               Ollama: stopped | Start / Stop services |
|      status, models, desktop settings                | Open dashboard in browser | Settings  |
|   2. once the backend is healthy the window          | Quit                                  |
|      navigates to http://127.0.0.1:<port>/                                                    |
|      (dashboard served by the backend)          Service manager (Rust)                       |
|                                                  - sidecar supervisor (restart + backoff)     |
|                                                  - health checks every 10 s                   |
|                                                  - Ollama detect / `ollama serve` / pull      |
|                                                  - optional `docker compose up -d`            |
|                                                  - settings.json, audio devices (cpal)        |
+-----------------------------------+----------------------------------------------------------+
                                    | spawns, MA_* env, stdin pipe (watchdog)
                                    v
        meetmind-api sidecar  (PyInstaller one-file build of services/api + uvicorn)
          serves /api/* and the bundled dashboard (MA_FRONTEND_DIST=<resources>/dashboard)
                 |                                  |
                 v                                  v
        Ollama (user-installed,            SearXNG (optional, e.g. Docker or another host)
        http://127.0.0.1:11434)
```

- **Shell** (`apps/desktop/src`, about 7 KB CSS + 19 KB JS): dark-first, uses
  `packages/ui/tokens.css`. Views: Status (backend, Ollama, sign-in mode), Models (Ollama models,
  disk use, "Pull model" with streamed progress, hardware requirements) and Settings (backend
  mode, port, URLs, data folder, startup options, microphone/speaker). It only talks to Rust
  through Tauri commands; the dashboard origin (`http://127.0.0.1:<port>`) gets no IPC access.
- **Backend sidecar**: `binaries/meetmind-api-<target-triple>` (Tauri `externalBin`), started
  with `--host 127.0.0.1 --port <port>` and these variables:

  | Variable | Value |
  |---|---|
  | `MA_DATA_DIR` | `<app data dir>/data` (or the folder chosen in Settings) |
  | `MA_PORT`, `MA_HOST`, `MA_PUBLIC_BASE_URL` | `8000`, `127.0.0.1`, `http://127.0.0.1:8000` |
  | `MA_FRONTEND_DIST` | `<resources>/dashboard` (the dashboard build) |
  | `MA_OLLAMA_URL`, `MA_SEARXNG_URL` | from Settings |
  | `MA_BROWSER_EXECUTABLE` | detected Chrome / Edge / Chromium (unless already set) |
  | `MA_BROWSER_PROFILE_DIR` | `<data>/browser-profiles` |
  | `MA_PIPER_VOICES_DIR`, `MA_PIPER_VOICE` | `<data>/piper`, `<data>/piper/en_US-ljspeech-medium.onnx` (unless set) |
  | `MA_DESKTOP_PARENT_PID`, `MA_DESKTOP_WATCH_STDIN=1` | orphan protection (below) |

  Any other `MA_*` variable in the app's environment is inherited, and Settings has an
  `extra_env` map (in `settings.json`) for advanced overrides. Output goes to
  `<log dir>/backend.log` (rotated at 5 MB). When the process exits unexpectedly it is restarted
  after 1, 2, 4, 8, 16, 32, then every 60 seconds; a run longer than 60 s resets the backoff.
  On Stop/Quit it gets SIGTERM (graceful uvicorn shutdown) and is killed after 5 s. If the
  desktop app itself crashes or is force-killed, the sidecar sees EOF on its stdin pipe (or its
  parent PID disappear) and exits, so no orphan keeps the port.
  If something already answers `/api/health` on the port (a dev server, Docker), the app uses it
  instead of starting a second backend; if the port is taken by another program it says so.
- **Health checks**: every 10 s (every second while the backend is starting) the app calls
  `GET /api/health` on the backend and `GET /api/tags` on Ollama, updates the tray status line and
  tooltip, and emits a `services-status` event to the shell. The shell also reads
  `GET /api/auth/status` and `GET /api/settings` (configured LLM model for "Pull model").
  If the backend goes down while the window shows the dashboard, the window returns to the shell.
- **Ollama**: detected at the configured URL. If it is not running and the `ollama` binary is on
  PATH (or in its usual install location), the app starts `ollama serve` (local URLs only) and
  stops it again on Quit. If it is not installed, the shell links to https://ollama.com/download.
  Ollama is never bundled. Model pulls use `POST /api/pull` with streamed progress.
- **Docker mode** (optional): runs `docker compose up -d` / `docker compose stop` in a MeetMind
  checkout chosen in Settings and then uses `http://127.0.0.1:<port>`.
- **External mode**: uses a backend that already runs elsewhere (e.g. a home server).
- **Tray, window**: closing the window hides it to the tray; Quit is in the tray menu.
  Single instance: launching the app again focuses the existing window.
  `--autostart` / `--minimized` start hidden; "Open MeetMind at login" uses
  tauri-plugin-autostart (LaunchAgent on macOS, registry Run key on Windows, XDG autostart on Linux).
- **No telemetry, no updater.** The app makes no network requests other than to the configured
  backend, Ollama and SearXNG URLs (and opening the Ollama/Docker download pages in the browser
  when you click them). No auto-updater is compiled in.

## Desktop settings

Stored as JSON (`settings.json`) in the app config dir; edited in the shell's Settings view.
Assistant settings (bot name, models, languages, privacy) stay in the backend and are edited in
the dashboard.

| Key | Default | |
|---|---|---|
| `backend_mode` | `sidecar` | `sidecar`, `docker` or `external` |
| `backend_port` | `8000` | |
| `external_backend_url` | | external mode |
| `ollama_url` / `searxng_url` | `http://127.0.0.1:11434` / `http://127.0.0.1:8080` | |
| `data_dir` | `<app data dir>/data` | `MA_DATA_DIR` |
| `docker_compose_dir` | | docker mode |
| `start_services_on_launch`, `manage_ollama`, `auto_open_dashboard` | `true` | |
| `autostart`, `start_minimized` | `false` | |
| `input_device` / `output_device` | system default | names from cpal; empty lists are fine |
| `default_model` | `qwen3:4b` | offered by "Pull model" when the backend reports none |
| `extra_env` | `{}` | extra `MA_*` variables for the sidecar |

## Where things are stored

| | Linux | macOS | Windows |
|---|---|---|---|
| Desktop settings | `~/.config/ai.meetmind.desktop/settings.json` | `~/Library/Application Support/ai.meetmind.desktop/settings.json` | `%APPDATA%\ai.meetmind.desktop\settings.json` |
| Backend data (`MA_DATA_DIR`: database, meetings) | `~/.local/share/ai.meetmind.desktop/data` | `~/Library/Application Support/ai.meetmind.desktop/data` | `%APPDATA%\ai.meetmind.desktop\data` |
| Whisper models (faster-whisper) | `<data>/whisper` | same | same |
| Piper voices | `<data>/piper` | same | same |
| Logs (`backend.log`, `ollama.log`) | `~/.local/share/ai.meetmind.desktop/logs` | `~/Library/Logs/ai.meetmind.desktop` | `%LOCALAPPDATA%\ai.meetmind.desktop\logs` |
| Ollama models (LLM, embeddings) | `~/.ollama/models` (or `/usr/share/ollama/.ollama/models` for the system service) | `~/.ollama/models` | `%USERPROFILE%\.ollama\models` |

`OLLAMA_MODELS` moves the Ollama model store; the shell shows the folder it uses.

## Hardware requirements

| | |
|---|---|
| RAM | 8 GB minimum, 16 GB recommended |
| Disk | Qwen3 4B about 2.5 GB, Whisper small about 0.5 GB, Piper voice about 60 MB, embedding model (nomic-embed-text) about 270 MB, app about 160 MB installed |
| GPU | Optional. Ollama uses NVIDIA CUDA, AMD ROCm or Apple Metal; Whisper uses CUDA when available |
| OS | macOS 11+, Windows 10/11 (WebView2), Linux with WebKitGTK 4.1 (Ubuntu 22.04+, Debian 12+, Fedora 38+) |

## Building

Prerequisites on every OS: Node 22, Rust (stable), Python 3.11+ (only to build the sidecar).
Linux also needs `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev
libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev patchelf libasound2-dev`.
macOS needs the Xcode command line tools; Windows needs the MSVC build tools and WebView2.

```bash
# 1. dashboard (served by the sidecar)
cd apps/dashboard && npm ci && npm run build && cd -

# 2. backend sidecar for this machine (PyInstaller cannot cross-compile)
cd apps/desktop
npm ci
bash scripts/build-sidecar.sh            # Windows: powershell -File scripts\build-sidecar.ps1
#   -> src-tauri/binaries/meetmind-api-<target-triple>[.exe], then --check, --check-stt and a
#      smoke test (starts it with fake AI backends and calls /api/health and /api/config)

# 3. tests
npm test && npm run typecheck && (cd src-tauri && cargo test)

# 4. installers (beforeBuildCommand builds the shell and copies apps/dashboard/dist into
#    src-tauri/resources/dashboard via scripts/prepare-resources.mjs)
NO_STRIP=true npm run tauri build                         # Linux: .deb, .rpm, .AppImage
npm run tauri build -- --bundles app,dmg                  # macOS
npm run tauri build -- --bundles msi,nsis                 # Windows
```

`NO_STRIP=true` matters for the AppImage: linuxdeploy would otherwise strip the PyInstaller
sidecar, which cuts off its embedded archive. In containers without FUSE, set
`APPIMAGE_EXTRACT_AND_RUN=1`. For development: `npm run tauri dev` (needs the sidecar binary
and, for the dashboard, `node scripts/prepare-resources.mjs`; `MEETMIND_ALLOW_NO_DASHBOARD=1`
writes a placeholder page instead).

`scripts/mock_ollama.py` is a small fake Ollama (`/api/tags`, streaming `/api/pull`) for working
on the Models view without downloading models.

CI: `apps/desktop/ci/desktop-release.yml` (to be moved to `.github/workflows/`) builds all four
targets on GitHub-hosted runners (macos-14 arm64, macos-13 x86_64, windows-latest,
ubuntu-22.04), runs the tests, uploads the installers and, for tags, drafts a release.

### Sidecar notes

- PyInstaller one-file build of `services/api` with `uvicorn`, the `stt` extra
  (faster-whisper, CTranslate2, onnxruntime for Silero VAD), `alembic` (migrations, shipped as
  source files by `sidecar/hooks/hook-app.py`) and `trafilatura`. About 160 MB on Linux; it
  unpacks to a temp folder at each start (about 5 s on first start).
- **PyAV is replaced by a stub** (`sidecar/stubs/av`). faster-whisper imports PyAV only to decode
  audio files; the backend always passes decoded PCM. The PyAV wheels bundle an FFmpeg build
  with GPL parts (libx264), so leaving it out keeps the bundle permissive. `--with-pyav` (sh) or
  `-WithPyAV` (ps1) bundles the real one.
- **Playwright's browser is not bundled** (hundreds of MB). The Python package and its Node
  driver are. For the participant-bot mode the app detects an installed Chrome, Edge or Chromium
  and passes it as `MA_BROWSER_EXECUTABLE`; set that variable yourself to use another browser.
  The meeting-extension mode needs no browser on the backend side.
- Piper (TTS) is a separate program and is not bundled: install `piper` on PATH and put voices
  in `<data>/piper`, or set `MA_TTS_BACKEND=espeak` / `fake`.

## Signing and notarization

Unsigned builds work but trigger Gatekeeper (macOS) and SmartScreen (Windows) warnings.

- **macOS**: set `APPLE_CERTIFICATE` (base64 .p12), `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_SIGNING_IDENTITY`, and for notarization `APPLE_ID`, `APPLE_PASSWORD` (app-specific
  password) and `APPLE_TEAM_ID`. `tauri build` signs the app and the sidecar with the hardened
  runtime and `src-tauri/entitlements.plist` (microphone, plus
  `allow-unsigned-executable-memory` and `disable-library-validation`, which the PyInstaller
  sidecar needs because it loads the libraries it unpacks at run time). Notarization of the
  one-file sidecar is untested; if Apple rejects it, build the sidecar with PyInstaller's
  `--codesign-identity` so the embedded libraries are signed too.
- **Windows**: the workflow imports a .pfx from `WINDOWS_CERTIFICATE` /
  `WINDOWS_CERTIFICATE_PASSWORD` and passes its thumbprint to Tauri. Azure Trusted Signing works
  through `bundle.windows.signCommand` instead.
- **Linux**: packages are unsigned; publish SHA256 sums (the release job does).

## What was verified

Verified on Linux x86_64 (Ubuntu 24.04 container, Xvfb):

- `cargo test` (27 tests), `cargo clippy --all-targets` clean, `npm test` (11 tests), `tsc`.
- `scripts/build-sidecar.sh` built the sidecar; `--check`, `--check-stt` and the smoke test
  passed (`/api/health` and `/api/config` answered about 5 s after start).
- `tauri build` produced `.deb`, `.rpm` and `.AppImage` (with `APPIMAGE_EXTRACT_AND_RUN=1`).
- The installed `.deb` was run under Xvfb with `MA_LLM_BACKEND=fake MA_STT_BACKEND=fake
  MA_TTS_BACKEND=fake`: the sidecar started with the expected `MA_*` environment, the health check
  turned green (about 5 s), the shell views rendered, the window opened the dashboard served by
  the sidecar (automatically and with the button), Stop services / Start services worked
  (SIGTERM, port freed, restarted), killing the backend made the supervisor restart it and sent
  the window back to the shell meanwhile, the backoff was observed with a backend that failed at
  start, settings were saved from the UI to `settings.json`, and a pull with streamed progress
  ran against `scripts/mock_ollama.py`. Killing the desktop app with SIGKILL or SIGTERM made the
  sidecar exit within a second (no orphan). The AppImage was also started
  (`APPIMAGE_EXTRACT_AND_RUN=1`) and served the API and dashboard. Screenshots:
  `apps/desktop/screenshots/`.

Not verified here:

- macOS and Windows builds, the `.ps1` script, signing, notarization and the CI workflow itself
  (only its YAML syntax was checked). These are written to the documented Tauri/PyInstaller
  behaviour but have not been run.
- The tray icon and menu were created without errors, but Xvfb has no StatusNotifier host, so the
  menu itself was not seen or clicked.
- Real Ollama and real speech models (no models were downloaded); model pulls were exercised
  against `scripts/mock_ollama.py`.
- Audio device listing returned empty lists (no sound devices in the container).

## Known limitations

- macOS needs the microphone permission string: `src-tauri/Info.plist` sets
  `NSMicrophoneUsageDescription` and the entitlements include `device.audio-input`.
- The desktop app does not capture system audio (macOS/Windows loopback) in this version. Meetings
  are handled by the Chrome extension (tab audio) or the participant bot. The preferred
  microphone/speaker are stored and exposed (`list_audio_devices`, settings) for later use.
- The sidecar is a one-file executable: first start after install or update takes a few seconds
  while it unpacks; antivirus software on Windows may scan it.
- HTTPS to Ollama/SearXNG is not supported by the desktop health checks (local HTTP only; no TLS
  stack is compiled in). The backend itself can still reach HTTPS URLs.
- Linux: the tray needs an AppIndicator/StatusNotifier host (GNOME needs the AppIndicator
  extension). On Wayland, WebKitGTK may need `WEBKIT_DISABLE_DMABUF_RENDERER=1` on some GPUs.
- macOS x86_64 CI uses `macos-13`, which GitHub is retiring; switch to `macos-15-intel` if jobs
  are not picked up.

## Licenses

Rust crates: MIT / Apache-2.0 / BSD / ISC / Zlib / Unicode-3.0, plus MPL-2.0 (file-level
copyleft) in `cssparser`, `selectors`, `dtoa-short`, `option-ext` (via Tauri/wry). No GPL crates.
npm (shell): `@tauri-apps/api`, `@tauri-apps/cli` (Apache-2.0 OR MIT), `vite`, `vitest` (MIT),
`typescript` (Apache-2.0).
Sidecar build: PyInstaller (GPL-2.0-or-later with the bootloader exception, which allows
distributing the frozen app under any license), pyinstaller-hooks-contrib (GPL-2.0 / Apache-2.0,
build time only). Bundled Python packages are MIT / BSD / Apache-2.0 / PSF, with certifi and tqdm
under MPL-2.0. System libraries: WebKitGTK, GTK and libayatana-appindicator (LGPL) are linked
dynamically; the `.deb`/`.rpm` depend on the system copies, while the AppImage bundles them.

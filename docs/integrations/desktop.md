# Lumi desktop app

`apps/desktop` (Tauri v2) is Lumi as a one-download app, like Claude Desktop: people install it,
a small glowing orb appears on the edge of the screen, and when they join a meeting Lumi asks
"Hey, can I join in?". Nothing else to install: no Docker, no Python, no terminal, no model
server. The app runs its own engine (the `lumi-api` sidecar, a PyInstaller build of
`services/api`) with `MA_DESKTOP=1`, ships the language-model runtime (`llama-server`) and the
voice (Piper), and the engine downloads the models on first launch.

Interfaces used: [docs/architecture/interfaces.md](../architecture/interfaces.md), section
"v2: Lumi desktop companion" (companion settings, detections, setup, runtime). Brand:
[packages/ui/brand.md](../../packages/ui/brand.md).

## Install experience

| OS | Download | Notes |
|---|---|---|
| macOS 13+ (Apple silicon, Intel) | `Lumi_<version>_aarch64.dmg` / `_x64.dmg` | Drag to Applications. Lumi lives in the menu bar; its Dock icon only shows while the settings / dashboard or welcome window is open. |
| Windows 10/11 x64 | `Lumi_<version>_x64-setup.exe` (NSIS) or `.msi` | WebView2 is fetched by the installer when missing. |
| Linux x86_64 | `Lumi_<version>_amd64.deb` or `Lumi_<version>_amd64.AppImage` | `.deb` depends on WebKitGTK 4.1, GTK 3, ayatana-appindicator and `libpulse0` (present on desktops with PulseAudio or PipeWire). |

First launch opens the welcome window (`onboarding.html`). First run is three screens (older saved steps map onto them, so an interrupted first run resumes):

1. **Sign in**: "Continue with ..." (then, for Google or Microsoft, the optional calendar step).
2. **Get ready**: the privacy promise in four short cards (everything runs on this computer; Lumi
   asks before it joins; only search words leave; delete anything any time) and the download choice,
   Standard or Light, with the size that fits this computer already picked (the app reads the total
   RAM and recommends Standard with 12 GB or more, Light below). "Download and continue" starts
   `POST /api/setup/install {"profile"}` and moves straight on; the download keeps going in the
   background with a progress bar under the steps. Clicking it (or "Details") opens the download
   page: an overall ring with percentage, speed and time left, one row per component (generic names
   only: Language model, Speech recognition, Search memory, Voice), Pause (`POST /api/setup/cancel`),
   Resume (install again; partial files are resumed by the engine), Stop and choose again. Progress
   comes from WS `setup_progress` / `setup_done` (plus a 5 s `GET /api/setup/status` poll as a safety
   net). An interrupted download resumes on the next launch. Errors are shown in plain words
   ("I couldn't reach the download server..."), never with file or model names.
3. **Almost done**: the microphone (and on macOS, Screen & System Audio Recording) per OS (below;
   left out on Linux, where nothing needs allowing), when to join (one menu with the five levels,
   Always ask by default), "Open Lumi when I log in" (on) and "Show me on the edge of the screen"
   (on). Finish writes `companion.launch_at_login` / `show_companion` through `PUT /api/settings`, enables the
   login item, closes the window and shows the orb with a short hello.

The UI never names models or libraries; technical names appear only in Settings > About
(open-source licences, from a static list plus `GET /api/setup/about`).

### Download sizes and hardware

| | Standard | Light |
|---|---|---|
| Download (engine manifest) | about 3.2 GB (language model 2.5 GB, speech 0.49 GB, memory 0.15 GB, voice 0.06 GB) | about 2.2 GB (language model 1.8 GB, speech 0.15 GB, memory 0.15 GB, voice 0.06 GB) |
| Memory | 12 GB or more (16 GB is comfortable) | 8 GB |
| App itself | about 327 MB installed (.deb download 226 MiB), AppImage 278 MiB | same |
| GPU | optional: the bundled runtime uses Metal on Apple silicon; the Linux and Windows builds pick the best CPU code path at run time (SSE4.2 up to AVX-512), see the fetch script for GPU options | |
| OS | macOS 13+ (system audio needs ScreenCaptureKit), Windows 10/11 (WebView2), Linux with WebKitGTK 4.1 (Ubuntu 22.04+, Debian 12+, Fedora 38+) and PulseAudio or PipeWire | |

## Permissions per OS

| | Microphone | What the user hears (system audio) | Meeting window titles |
|---|---|---|---|
| macOS | Prompt on first use (`NSMicrophoneUsageDescription`); onboarding has an "Allow microphone" button that opens the mic briefly to trigger it | ScreenCaptureKit (v4) needs "Screen & System Audio Recording": the first capture shows macOS's prompt; while it is missing Lumi listens through the microphone only and the orb explains why with an "Allow" button that opens System Settings > Privacy & Security > Screen & System Audio Recording | Needs "Screen & System Audio Recording" (window names from `CGWindowListCopyWindowInfo` are empty without it); onboarding links to the pane. Without it, Lumi still detects desktop apps (process + microphone) and Meet via the extension. |
| Windows | Settings > Privacy > Microphone > "Let desktop apps access your microphone" (onboarding opens the page) | WASAPI loopback, no permission | No permission |
| Linux | None (sound server) | Monitor of the default sink, no permission | X11 / XWayland windows; not native Wayland windows |

The hardened-runtime entitlements (`src-tauri/entitlements.plist`) allow microphone input, the
PyInstaller engine (unsigned executable memory, library validation off) and JIT for the model
runtime.

## Architecture

```
+------------------------------------- Lumi (Tauri v2, Rust) --------------------------------------+
| Windows                                                                                            |
|  companion  transparent, frameless, always-on-top, skip-taskbar, all workspaces; 96x96 orb,         |
|             456x236 bubble, 440x124 toast, 356x468 panel; snapped to the left/right screen edge     |
|  onboarding first run                                                                              |
|  main       settings + status (bundled page); "Open Lumi" navigates to the dashboard served by      |
|             the engine (http://127.0.0.1:<port>/, no IPC access for that origin)                   |
| Tray        Lumi -- Ready / Downloading models 42% / In a meeting / Paused until 15:00              |
|             Open Lumi | Show companion | Leave meeting | Pause > 1 hour, tomorrow, until I resume,  |
|             Resume | Settings... | Quit Lumi   (icon: red dot while recording, grey while paused)   |
| Rust                                                                                               |
|  sidecar.rs  supervises lumi-api (restart with backoff, logs, orphan protection)                    |
|  events.rs   WS /api/ws?meeting=*  -> meeting_detected, detection_updated, setup_progress, ...      |
|  companion/  prompt, join/leave, toasts, pause, settings sync (GET/PUT /api/settings companion)     |
|  detect/     every 2 s: processes, microphone users, window titles -> POST /api/companion/detections|
|  capture/    mic + system audio -> 16 kHz mono PCM16 -> WS stream_url (reconnects)                 |
|  notify.rs   native "Hey, can I join in?" notification when the orb is hidden                       |
+--------------------------------+-------------------------------------------------------------------+
                                 | spawns with MA_DESKTOP=1 ... ; stdin pipe watchdog
                                 v
      lumi-api (engine)  --starts-->  llama-server (bundled, MA_LLAMA_SERVER_BINARY + MA_LLAMA_LIB_DIR)
                         --runs---->  piper (bundled, MA_PIPER_BINARY) for spoken answers
```

Sidecar environment (set by `sidecar::build_spec`; a variable already set in the app's own
environment, or in `extra_env`, wins where noted):

| Variable | Value |
|---|---|
| `MA_DESKTOP` | `1` (engine defaults for a single-user install) |
| `MA_DATA_DIR`, `MA_BROWSER_PROFILE_DIR` | `<app data>/data`, `<data>/browser-profiles` |
| `MA_HOST`, `MA_PORT`, `MA_PUBLIC_BASE_URL` | `127.0.0.1`, `8000` (Settings > Advanced) |
| `MA_LLM_BACKEND` | `llamacpp` (env wins), or `ollama` + `MA_OLLAMA_URL` / `MA_LLM_MODEL` for "Use my own server" |
| `MA_LLAMA_SERVER_BINARY` / `MA_LLAMA_LIB_DIR` | bundled `llama-server` next to the app executable / `<resources>/llama` |
| `MA_PIPER_BINARY` | bundled `<resources>/piper/piper[.exe]` when present |
| `MA_SEARCH_BACKEND` | `builtin` (env wins), or `searxng` + `MA_SEARXNG_URL` |
| `MA_FRONTEND_DIST` | `<resources>/dashboard` |
| `MA_BROWSER_EXECUTABLE` | detected Chrome / Edge / Chromium (participant mode) |
| `MA_DESKTOP_PARENT_PID`, `MA_DESKTOP_WATCH_STDIN=1` | the engine exits when the app is gone |

Ollama, SearXNG, Docker and an external server are kept as **Settings > Advanced** options only;
the default flow never mentions or needs them.

## The companion

- **Orb** (`src/lib/mascot.ts`, `mascot.css`): the shapes of `packages/ui/mascot.svg` as inline
  SVG, crisp at any scale. States from brand.md: idle (breathing + blinks every 4-7 s), asking
  (two hops, wide eyes), listening (two expanding rings), thinking (eyes up-right + shimmer),
  speaking (squint + glow following the voice level), paused (desaturated, closed eyes), error
  (flat eyes, red glow). A red dot shows while Lumi records. `prefers-reduced-motion` turns all
  animation off.
- **Placement**: drag the orb anywhere; when it rests it snaps to the nearer left/right edge at
  the same height. The edge and height are remembered per monitor (`companion_positions`, key
  `<monitor name>@<width>x<height>`). Bubble, toast and panel grow away from the edge so the orb
  stays where it is (`companion/layout.rs`, unit-tested). Shadows are drawn inside the
  transparent window, so there are no window-chrome artifacts.
- **Click**: the panel (320x420): status, the live meeting (app, title, elapsed time, Listening /
  Reconnecting indicator, Leave, Lumi's voice on/off), the last five answers with source chips
  (open in the browser), "Ask Lumi" (in a meeting `POST /api/meetings/{id}/ask`, otherwise
  `POST /api/assistant/ask`), a pause menu (1 hour / until tomorrow / until I resume / resume),
  settings and Open Lumi. Clicking elsewhere or Esc closes it.
- **Right-click**: native menu (Open Lumi, Leave meeting, Pause, Settings, Hide companion, Quit).
- **Hide**: from the menu, the tray or Settings > General (`companion.show_companion`); the tray
  stays.

## "Hey, can I join in?"

The engine decides (single source of truth: `settings.companion`, per-app overrides, snooze,
calendar); the app shows the decision. Detections arrive from the app's own detector (the answer
to its POST) and from WS `meeting_detected` (the Chrome extension and the calendar watcher report
there too); each detection id is handled once, and `detection_updated` with a final status
(joined / declined / expired / ignored) closes a prompt shown elsewhere.

- `decision: "ask"`: the orb does its asking animation and the bubble appears: app chip,
  "Hey, can I join in?", the meeting title (or its link), **Join**, **Not now** and a menu with
  "Always join <App> calls" (`always_app`), "Never join <App> calls" (`never_app`) and "Pause for
  1 hour" (`snooze`, 60 min). A thin bar counts down `ask_timeout_s` (or the detection's
  `expires_at`, whichever is first); then the app answers `decline` quietly. Keyboard: Enter =
  Join, Esc = Not now, Tab through the buttons; the bubble is an `alertdialog`.
- When the orb is hidden, the bubble is shown anyway at the orb's place (and hidden again
  afterwards) and a native notification is sent. On Linux (XDG notifications) it has **Join** and
  **Not now** buttons; on macOS and Windows it is informational (tauri-plugin-notification has no
  desktop action buttons), the bubble holds the buttons.
- `decision: "join" | "quiet"`: the app answers `join` itself and shows a toast "Lumi joined" /
  "Lumi is taking notes quietly" with **Leave**, plus "Tell everyone I'm taking notes" when
  `remind_consent` is on.
- **Join** = `POST /api/companion/detections/{id}/respond {"action":"join","mode":
  settings.companion.join_mode}`. With `listen_local` the answer has `stream_url`; the app starts
  capturing and streams to it. With `participant_bot` the engine starts the visible participant
  (Google Meet / Teams links only) and the app only shows the meeting.
- **Leave** (toast, panel, tray, context menu) sends `{"type":"stop"}` on the stream (the engine
  finalises the meeting and the summary) or `POST /api/meetings/{id}/stop` for the participant.
  The meeting also ends locally when the engine reports `status` ended, and when the detector
  sees the meeting's signals disappear.

Settings > **Joining** (stored with `PUT /api/settings {"companion": {...}}`): the five permission
levels as radio cards (Always ask; Join without asking; Join meetings on my calendar, ask for the
rest; Join quietly; Never join), per-app overrides (Google Meet, Microsoft Teams, Zoom, Webex,
Slack huddles, Other: use the default / always ask / join without asking / join quietly / never),
**How Lumi joins** (Listen on this computer: works everywhere, nobody sees Lumi, tell people;
Join as a participant: visible AI participant, Meet and Teams links only, the host may have to
admit it), calendar links (private ICS URLs, `webcal://` accepted, at most 10), the ask timeout
and the consent reminder. Pausing writes `companion.snooze_until` (1 hour, tomorrow 08:00 local
time, or ten years for "until I resume"); Resume clears it.

## Meeting detection (`src-tauri/src/detect/`)

Every 2 s the detector takes a snapshot (processes, microphone users, window titles) and feeds a
debouncing state machine (`Detector`, unit-tested with fake snapshots):

- A desktop meeting app counts as in a call when its process runs **and** it uses the microphone
  for at least 3 s: Zoom (`zoom.us`, `Zoom.exe`, `zoom`, `CptHost`, `caphost`), Microsoft Teams
  (new: `ms-teams.exe`, `MSTeams`; classic: `Teams.exe`, "Microsoft Teams"; Linux `teams`,
  `teams-for-linux`), Webex (`Webex`, `CiscoCollabHost`, `atmgr`), Slack huddles (`Slack` + mic).
- Browser meetings come from window titles: `Meet - abc-defg-hij`, `meet.google.com/abc-defg-hij`
  (a Meet code counts after 2 s, even before the microphone is on: that is the pre-join screen,
  the moment to ask), "Meet - <name>", "... | Microsoft Teams", "Zoom Meeting", Webex (these need
  the browser to use the microphone). Browser suffixes ("- Google Chrome", "- Microsoft Edge",
  "and 2 more pages - Profile 1") and tab prefixes are handled. A started browser meeting stays
  alive while the browser keeps the microphone, so switching tabs does not end it.
- A meeting ends after 20 s without any of its signals.
- Lumi's own capture is never a meeting: microphone users with Lumi's process id or the audio
  client name "Lumi" are ignored, and where the OS cannot attribute microphone use (older macOS),
  Lumi's own recording does not start a detection.
- The Chrome extension reports Meet URLs to the engine itself (`source: "extension"`); the engine
  merges duplicates of the same meeting within 10 minutes.

Microphone attribution per OS:

| OS | How | Attribution |
|---|---|---|
| Linux | `pactl -f json list source-outputs` + `list sources` (text output parsed on pactl < 16); works with PulseAudio and PipeWire | per process (`application.process.id`, binary, client name); recordings of speaker monitors and internal filter streams do not count |
| Windows | `HKCU\...\CapabilityAccessManager\ConsentStore\microphone\*` and `\NonPackaged\*`, `LastUsedTimeStop == 0` | per app (packaged id or executable path) |
| macOS 14.2+ | CoreAudio process objects (`kAudioHardwarePropertyProcessObjectList`, `kAudioProcessPropertyIsRunningInput`, `kAudioProcessPropertyPID`) | per process |
| macOS < 14.2 | `kAudioDevicePropertyDeviceIsRunningSomewhere` on the default input | none: the most likely running meeting app (Zoom > Teams > Webex > browser > Slack) gets it |

Window titles: X11 `_NET_CLIENT_LIST` (or the root's mapped children without a window manager)
through x11rb; Windows `EnumWindows`; macOS `CGWindowListCopyWindowInfo` (needs Screen
Recording). Native Wayland windows cannot be listed; there the process + microphone signals and
the extension still work.

## Listening on this computer (`src-tauri/src/capture/`)

After a `listen_local` join the app captures the microphone and what the user hears, converts
each to 16 kHz mono (windowed-sinc resampler with anti-aliasing, unit-tested), mixes them on a
clock (exactly 16 000 samples per second of wall time, 200 ms prebuffer, bounded backlog) and
sends PCM16 LE binary frames of 100 ms to `stream_url` (the extension stream protocol). The
stream reconnects with backoff (0.5 s .. 8 s) and keeps up to 30 s of audio while offline; it
pings every 20 s and sends `{"type":"stop"}` on Leave, at the end of the meeting and on Quit.
`speak` commands are played on the default output unless Lumi's voice is muted, and the system
audio is ducked while Lumi speaks so it does not transcribe itself. The orb and the tray show the
recording indicator while capturing.

| OS | Microphone | System audio |
|---|---|---|
| Linux | PulseAudio / PipeWire record stream (libpulse-simple loaded at run time; ALSA via cpal as fallback); Settings > Audio lists the sound server's microphones | `@DEFAULT_MONITOR@` (monitor of the default output) |
| Windows | cpal (WASAPI) | cpal WASAPI loopback (input stream on the default output device) |
| macOS | cpal (CoreAudio) | ScreenCaptureKit (`capture/sck.rs`, macOS 13+, objc2 bindings): an `SCStream` on the main display with `capturesAudio`, 48 kHz stereo, Lumi's own sound excluded (`excludesCurrentProcessAudio`), video reduced to 2×2 px at 1 fps and not read |

v4: the two sources are no longer mixed. After `{"type":"audio_format","tagged":true}` every binary
frame is one tag byte plus PCM16 (`m` = microphone, which the engine labels "You"; `s` = system
audio, "Others"), each source on the same 16 kHz clock (contract v4, "Per-chunk audio source").

## Tray

Icon from `icons-src/` (rendered PNGs in `src-tauri/icons/tray/`): a colour orb for dark
panels/taskbars and a deeper one with a rim for light ones (chosen from the system theme), a red
recording dot, a grey paused variant, and monochrome template images for the macOS menu bar.
Single instance (a second launch opens Lumi), launch at login (tauri-plugin-autostart, turned on
by onboarding), starts minimized to the orb (`--autostart`).

## Settings and storage

Desktop settings (`settings.json` in the app config dir): engine mode/port, runtime and search
choice, microphone, "also listen to what I hear", voice mute, onboarding progress, the orb's
position per monitor and a cached copy of `settings.companion` (the engine's copy wins).

| | Linux | macOS | Windows |
|---|---|---|---|
| Desktop settings | `~/.config/ai.lumi.desktop/settings.json` | `~/Library/Application Support/ai.lumi.desktop/settings.json` | `%APPDATA%\ai.lumi.desktop\settings.json` |
| Engine data (`MA_DATA_DIR`: database, meetings, downloaded models in `models/`) | `~/.local/share/ai.lumi.desktop/data` | `~/Library/Application Support/ai.lumi.desktop/data` | `%APPDATA%\ai.lumi.desktop\data` |
| Logs (`backend.log`) | `~/.local/share/ai.lumi.desktop/logs` | `~/Library/Logs/ai.lumi.desktop` | `%LOCALAPPDATA%\ai.lumi.desktop\logs` |

## Building

Prerequisites: Node 22, Rust stable, Python 3.11+ (engine build). Linux:
`libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev
libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev patchelf libasound2-dev`. macOS: Xcode
command line tools. Windows: MSVC build tools.

```bash
cd apps/dashboard && npm ci && npm run build && cd ../desktop
npm ci
bash scripts/build-sidecar.sh        # lumi-api-<target> (PyInstaller; build on each OS/arch)
bash scripts/fetch-llama-server.sh   # llama-server-<target> + llama-libs-<target> (pinned, sha256-checked)
bash scripts/fetch-piper.sh          # piper-<target>/ (Linux, Windows; skipped on macOS)
npm test && npm run typecheck && (cd src-tauri && cargo test)
bash scripts/linux-real-tests.sh     # Linux
T=x86_64-unknown-linux-gnu
NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 \
  LD_LIBRARY_PATH=$PWD/src-tauri/binaries/llama-libs-$T:$PWD/src-tauri/binaries/piper-$T \
  npx tauri build --bundles deb,appimage
```

`tauri build` runs `npm run build` (the three pages) and `scripts/prepare-resources.mjs`, which
copies the dashboard, the llama.cpp libraries and Piper into `src-tauri/resources/` (bundled as
`dashboard/`, `llama/`, `piper/`). `NO_STRIP` keeps the PyInstaller engine intact; the AppImage
needs `LD_LIBRARY_PATH` so linuxdeploy finds `llama-server`'s libraries. If `llama-server` could
not be fetched, a placeholder file starting with `LUMI-PLACEHOLDER-SIDECAR` can stand in for the
build; the app ignores placeholders.

Release workflow `.github/workflows/desktop-release.yml` (v4, `tauri-apps/tauri-action`): macOS
Apple silicon (`macos-14`) and Intel (`macos-15-intel`) as two jobs (PyInstaller cannot build a
universal engine), Windows x64 (NSIS + MSI), Linux x64 (deb, AppImage, rpm). Each job sets the
version from the tag (`scripts/set-version.mjs`), builds the dashboard and the engine, fetches
llama-server and Piper, runs the tests (Linux also the real detection and capture tests under
Xvfb + PulseAudio), builds with tauri-action, smoke-tests the result (`scripts/smoke-test.py`:
the native messaging host answers `ping`; the app runs headless with a throw-away home and writes
`engine.json` and the browser host manifests; on Linux also the AppImage) and, for a tag, uploads
everything plus `latest.json` to a **draft** release; a last job adds `SHA256SUMS.txt`.

| Secret / variable | Used for |
|---|---|
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` | Developer ID signing with the hardened runtime and `entitlements.plist` (app and sidecars) |
| `APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID` | notarization and stapling |
| `WINDOWS_CERTIFICATE` (base64 .pfx), `WINDOWS_CERTIFICATE_PASSWORD` | Authenticode (thumbprint config) |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` + variables `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE` | Azure Trusted Signing instead of a .pfx (`trusted-signing-cli` as `signCommand`) |
| `SIGNPATH_API_TOKEN` + variable `SIGNPATH_ORGANIZATION_ID` (optional `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_POLICY_SLUG`) | free SignPath Foundation signing for tagged Windows releases, in two approved requests (programs, then installers); see `docs/release/windows-signing.md` |
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` + variable `LUMI_UPDATER_PUBKEY` | updater signatures (`createUpdaterArtifacts`) and `latest.json`; the public key is compiled into the app |
| variable `LUMI_UPDATE_OWNER` (default: this repository) | update endpoint `https://github.com/<OWNER>/lumi/releases/latest/download/latest.json` (`owner/repo` also accepted) |
| `LUMI_GOOGLE_CLIENT_ID`, `LUMI_GOOGLE_CLIENT_SECRET`, `LUMI_GITHUB_CLIENT_ID`, `LUMI_GITHUB_CLIENT_SECRET`, `LUMI_MICROSOFT_CLIENT_ID`, `LUMI_CLAUDE_CLIENT_ID` | sign-in providers compiled into the app (a provider without an ID is hidden) |
| variable `LUMI_EXTENSION_IDS` | store IDs of the extension added to the native host's `allowed_origins` |

Every secret is optional: without them the Windows installers are unsigned and the Mac app is ad-hoc
signed (Smart App Control blocks it; Gatekeeper asks for Open Anyway) and the app does not update itself. `ci.yml` runs the desktop tests, clippy, the real Linux
tests and the smoke test on every push.

### Developing without models

`scripts/mock_backend.py` implements health, settings (with `companion`), setup with simulated
downloads and progress events, detections + respond, the event WebSocket and the session stream
(it records what it receives: `GET /mock/stream-stats`), plus `POST /mock/detect` to raise a
prompt and `POST /mock/answer` to publish an answer. Point the app at it with
`{"backend_mode":"external","external_backend_url":"http://127.0.0.1:8765"}` in
`settings.json`, or run the real engine with `MA_LLM_BACKEND=fake MA_STT_BACKEND=fake
MA_TTS_BACKEND=fake`.

## v4: final product

### Browser extension pairing (`src-tauri/src/nmhost.rs`, `engine_link.rs`)

- The bundled engine is started with two tokens created once per installation
  (`<app data dir>/local-tokens.json`, 0600): `MA_API_TOKEN` (full access: this app, and the
  dashboard in the main window, which gets it in its own `localStorage` on first load) and
  `MA_EXTENSION_TOKEN` (accepted by the engine only on the extension's endpoints, see
  `services/api/app/security.py`, `EXTENSION_SCOPE`). An `MA_API_TOKEN` set by the user still wins.
- The running app writes `<app data dir>/engine.json` (0600) with `{port, url, extension_token, pid,
  app_version, account}` and removes it on quit. `account` (name, email, picture, no secrets)
  follows the engine's `account` event and `GET /api/account`.
- On every start the app writes the native messaging host manifest `ai.lumi.desktop` for Chrome,
  Chrome Beta, Chromium, Edge and Brave (Linux `~/.config/<browser>/NativeMessagingHosts/`, macOS
  `~/Library/Application Support/<browser>/NativeMessagingHosts/`, Windows one JSON file in the app
  data dir plus `HKCU\Software\<vendor>\NativeMessagingHosts\ai.lumi.desktop`). `path` is the
  executable (the AppImage itself, not its mount), `allowed_origins` the dev ID from
  `apps/extension/EXTENSION_ID` plus `LUMI_EXTENSION_IDS` (build time). Unchanged files are not
  rewritten.
- Started by a browser (`lumi chrome-extension://<id>/`), the executable runs the host instead of
  the app: no window, framed JSON on stdin/stdout. `pair` → `paired` (engine URL, extension token,
  account, version) when engine.json names a live process whose engine answers; `starting` while
  it starts; otherwise it starts Lumi detached in the background (`--background`; macOS through
  `open -g`, Windows with `CREATE_BREAKAWAY_FROM_JOB` so Chrome's job object doesn't end it) and
  answers `starting`, or `not_running` when that fails. `ping` → `pong`.

### Orb controls and notices (`companion/mod.rs`, `src/lib/notices.ts`)

- A small Leave button on the orb while Lumi is in a meeting (on hover / keyboard focus), plus
  Leave in the panel and the "joined" toast; global Pause stays in the panel.
- After "Lumi, stop listening" (`stopped_listening`, or the stream's own notice) the capture stops
  and the toast and panel offer **Rejoin** (answering the same detection again with the same
  join mode, or reporting the meeting anew when the detection is gone). Leave offers Rejoin for
  10 minutes too.
- Engine notices, one friendly line each: `fallback_local` (Lumi starts listening on this computer
  by itself, then says why), `platform_changed` ("Lumi had trouble with Google Meet's screen; it's
  listening on this computer instead"), `muted_by_host`, `rejoining` (also a line under the
  meeting title), `declined` ("The host didn't let Lumi in"), `removed`. A final `status` with
  `join_outcome` `failed:*` / `auth_required` says nothing and waits for the fallback (and says
  "Lumi couldn't get into the call" with Rejoin if none comes within 8 s).
- Tool approvals have kinds: web search, new doc, whiteboard, recap; the bubble's chip, question
  and hints are worded per kind (`src/lib/approval.ts`).
- macOS without the screen & system audio permission: the orb explains it and offers "Allow",
  which asks macOS once and then opens the System Settings pane.

### Team server (Settings > Advanced > "Use a team server")

Address + access code (from IT). When set, the app starts no engine of its own and talks to the
server (`https://` added when no scheme is typed; `wss://` for its streams, rustls with the OS
trust store); participant bots then run on that server. Saved in `settings.json` (`team_server:
{url, token}`, file mode 0600) and handed to the extension through engine.json. "Run Lumi on this
computer again" switches back. Setting up the server: [docs/deployment.md](../deployment.md#team-server).

### Auto-updates (`src-tauri/src/updater.rs`)

`tauri-plugin-updater` (+ `tauri-plugin-process` for the relaunch). Release builds with
`LUMI_UPDATER_PUBKEY` and `LUMI_UPDATE_OWNER` check 45 s after start and then daily (Settings >
About > "Keep Lumi up to date", on by default), download a newer version in the background and
show "Lumi x.y.z is ready. Restart to update." with a Restart button (during a meeting only the
panel shows it). Restart stops capture and the engine, installs (Windows: NSIS passive mode) and
relaunches. Builds without a key (development) never check.
Setting up the key and what the release workflow checks: [docs/release/auto-updates.md](../release/auto-updates.md).

## Tests

- `cargo test` (85 tests): detection decisions with fake snapshots (debounce, end after 20 s,
  short mic blips, mic used by another app, Meet code without mic, tab switches, Teams web,
  Lumi's own capture, unattributed mic, unknown mic state, native Teams titles), pactl JSON/text
  parsing, Windows consent-store names, resampling (rate, 1 kHz tone, 12 kHz anti-aliasing, DC
  gain, chunking), mixer clock and limiter, stream reconnect + stop against a local WebSocket
  server, WAV decoding, settings (defaults, round trip, old files, validation, companion
  section, snooze), sidecar environment (desktop mode, own server, placeholders), window layout
  and edge snapping, status/mascot mapping, setup progress, prompt deadline, pause times, RAM
  recommendation.
- `npm test` (vitest, 22 tests): prompt countdown and actions, policy UI mapping, ICS parsing,
  onboarding progress reducer (byte-weighted progress, speed/ETA, pause, resume after restart,
  errors), friendly errors, no model names in labels, routes, answer rendering.
- `scripts/linux-real-tests.sh` (Xvfb + PulseAudio null sink/source):
  `real_detection_fires_and_ends` (a copy of `pacat` named `zoom` records from the microphone and
  an X window is titled "Meet - abc-defg-hij - Google Chrome": both are detected through the real
  providers, Meet after about 2 s and Zoom after 3 s of microphone use, and both end about 20 s
  after the process and window are gone) and `real_capture_streams_speech_at_16k` (espeak-ng
  speaks into the default sink; the capture of microphone + monitor streams to a local WebSocket
  at ~16 000 samples/s with speech RMS about 0.16 against 0.0000 before; Lumi's own recording
  streams are seen by the detector and ignored).

## What was verified

On Linux x86_64 (Ubuntu 24.04 container, Xvfb + openbox + xcompmgr, PulseAudio 16.1):

- `cargo test`, `cargo clippy --all-targets` (clean), `npm test`, `npm run typecheck`, the two real
  tests above.
- `.deb` and AppImage built with the engine built from the current `services/api`, the pinned
  llama-server and Piper. The installed `.deb` (`/usr/bin/lumi`, `/usr/lib/Lumi/...`) was run
  through first-run onboarding, a real detection, Join, 50 s of streaming (16 032 samples/s,
  speech RMS 0.17), Leave, pause, edge snapping, the tray, the hidden-orb notification, single
  instance (a second launch focuses the first) and Quit (the engine exits with the app). The
  AppImage was run with the real engine: its sidecar environment points at the bundled
  `llama-server` (runs, `--version` 1.1.1 build 13000) and Piper; the model download failed only
  because the model host is blocked in the container, and the error screen shows plain words.
  Screenshots: `apps/desktop/screenshots/`.
- The app run against `scripts/mock_backend.py`: onboarding end to end (download progress,
  permissions, joining, finish), the orb on the right and, after a real drag, snapped to the left
  edge and remembered; a real window titled "Meet - abc-defg-hij" detected by the app's own
  detector, reported to the backend and answered with the bubble; the bubble menu; Join ->
  capture -> 47 s streamed at 16 067 samples/s, recording dot on orb and tray; panel with
  answers, Ask Lumi, Leave (stop sent), pause / resume (`snooze_until` written and cleared),
  right-click menu, tray menu with the pause submenu, hidden orb -> XDG notification whose
  "Not now" action declined the detection; Settings sections writing `PUT /api/settings`.
- The app run with the real engine sidecar (`MA_DESKTOP=1`, fake AI backends): sidecar
  environment checked in `/proc`, real setup status in onboarding, a real install attempt (model
  host blocked in the container) shown as a plain-language error and resumed after a restart,
  detection of the meeting window reported to the real engine, Join -> `listen_local` session ->
  the engine reported 14.9 s of audio in 149 frames, Ask Lumi answered by the engine, Leave ->
  meeting `ended`.

Not verified (no macOS or Windows machine here):

- macOS and Windows were not built or run. The Rust crate type-checks for
  `x86_64-pc-windows-msvc` (`cargo check`), and the macOS detection modules (CoreAudio and
  CoreGraphics FFI) type-check for `aarch64-apple-darwin`; the rest of the macOS-only code
  (activation policy, template tray icon) follows the Tauri API but was not compiled for macOS.
- Windows: microphone attribution from the registry, `EnumWindows` titles, WASAPI loopback
  capture, notifications, MSI/NSIS installers.
- macOS: microphone prompt, CoreAudio process attribution (14.2+) and the older fallback,
  window titles with Screen Recording, transparent always-on-top window on all Spaces, template
  tray icon, dmg, signing and notarization.
- Real Zoom / Teams / Webex / Slack clients (Linux used a renamed recorder process) and real
  browsers (a WebKit window and an X window with a Meet title were used).
- A real model download (Hugging Face is blocked in the container) and real transcription.

## Known limitations

- macOS system audio (ScreenCaptureKit) needs macOS 13 and the screen & system audio recording
  permission; it was type-checked for both Mac targets but not run on a Mac (no Mac here).
- Native Wayland windows' titles cannot be read; browser meetings on Wayland are detected through
  the Chrome extension or by the browser's microphone use with a Teams/Zoom/Webex title on XWayland.
- On macOS and Windows the native notification has no Join / Not now buttons; the bubble does.
- Piper (Lumi's voice) is not bundled on macOS: the pinned Piper release's macOS archives lack its
  libraries. Listening, notes and answers work; answers are shown, not spoken.
- Without the screen & system audio permission on macOS, Lumi hears only the user's microphone.
- Detection relies on process names and window titles that meeting apps can change; the
  patterns are in `detect/mod.rs`.

## Licences

The app is Apache-2.0. New Rust dependencies: sysinfo (MIT), tokio-tungstenite (MIT),
tungstenite (MIT/Apache-2.0), chrono (MIT/Apache-2.0), base64 (MIT/Apache-2.0), x11rb +
x11rb-protocol (MIT/Apache-2.0, Linux), libloading (ISC, Linux), notify-rust (MIT/Apache-2.0,
Linux; brings zbus, MIT), tauri-plugin-notification (MIT/Apache-2.0; tauri-winrt-notification and
mac-notification-sys, MIT/Apache-2.0); all 531 crates in `Cargo.lock` have an MIT, Apache-2.0,
BSD, ISC, Zlib or MPL option. npm: `@fontsource-variable/inter` (font under SIL OFL 1.1; the
dashboard already uses it). Bundled programs: llama.cpp `llama-server` (MIT), Piper (MIT) with
onnxruntime (MIT) and espeak-ng (GPL-3.0-or-later, shipped unmodified as a separate library and
program, listed in Settings > About and `piper/NOTICE.txt`). Models (downloaded, not bundled):
Qwen3 (Apache-2.0), Whisper / faster-whisper (MIT), nomic-embed-text (Apache-2.0), Silero VAD
(MIT), Piper voice (MIT, LJ Speech public domain).

v4 desktop-platform dependencies: tauri-plugin-updater and tauri-plugin-process (MIT/Apache-2.0;
bring minisign-verify (MIT), zip (MIT), tar, xattr, filetime, rustls-platform-verifier,
system-configuration, osakit, typed-path (MIT/Apache-2.0) and constant_time_eq (CC0-1.0 OR MIT-0 OR
Apache-2.0)), getrandom (MIT/Apache-2.0), winreg (MIT, Windows), and for macOS objc2, block2,
dispatch2, objc2-foundation, objc2-screen-capture-kit, objc2-core-media, objc2-core-audio-types,
objc2-core-graphics, objc2-core-foundation (MIT / Zlib / Apache-2.0); tokio-tungstenite's
`rustls-tls-native-roots` feature (rustls, rustls-native-certs: MIT/Apache-2.0/ISC). No crate with
the CDLA root list (webpki-roots) is compiled for the desktop targets.

# Lumi (formerly MeetMind AI): project status

_Last updated: 2026-12-24 (v4: final product build)._

## Phone reading (2027-01-02)
Read past meetings from a phone's browser on the same Wi-Fi: Settings › Phone, switch on, scan the QR code.
Off by default, read-only, desktop app only. A separate listener serves the phone page; the main API stays
on 127.0.0.1. Pairing key in the QR link's fragment, every request and answer sealed with ChaCha20-Poly1305
under the phone's own key, local-network clients only, phones removable. Design and threat model:
`docs/architecture/phone.md`.

- Tested: engine `tests/test_phone.py` (26), dashboard `src/test/phone.test.tsx` (12), and
  `tests/integration/phone-flow.mjs` against a real engine with a phone-sized Chromium (pair, read, search,
  nothing readable on the wire, remove, turn off).
- Not verified: a real Android phone on a real Wi-Fi, the Windows and macOS firewall prompts, and the
  PyInstaller sidecar with the two new Python dependencies (`cryptography`, `segno`).

## v4 summary: the final product
Built to Lohitt's final brief. Contract and every deviation: `docs/architecture/interfaces.md` ("v4" and the
"v4 notes" sections). Live-call checklist: `docs/testing/live-calls.md`.

- **Sign-in:** Continue with Google, GitHub, Microsoft or Claude (OAuth/OpenID Connect + PKCE in the system
  browser, ID tokens verified; GitHub's account read from its API, added 2026-12-28), separate calendar consent for Google/Microsoft, tokens in the OS keychain, switch
  account, sign out, delete all my data. "Sign in with Claude" is a public beta (since 2026-12-16), so it is
  built for real, not behind a flag. Client IDs must be registered: `docs/integrations/sign-in.md`.
- **Joining:** Lumi joins Google Meet, Teams and Zoom (web client) as its own participant named **Lumi**, camera
  showing the violet orb, from a hidden browser on the user's computer; announces in chat that it is an AI
  assistant taking notes. Selectors in one versioned place with a self-check after join; lobby wait, declined
  (stays out, tells the user), removed, call ended, network drop with up to 3 rejoins, host mute, 8-hour cap,
  leaves when alone. Technical join failures fall back to listening on the computer and say why. Official
  platform routes are documented in `docs/integrations/official-routes.md`.
- **In the call:** speaker names (from the platforms' speaking indicators; "You"/"Others" when listening
  locally), answers in chat by default, web search only for the signed-in owner (guests can ask questions;
  their actions need the owner's OK), "Lumi, stop listening" for anyone, screen descriptions with a local
  vision model, memory of earlier meetings with the same people (can be turned off), prompt-injection
  hardening.
- **After the call:** meeting page, search across all meetings, ask your meetings, recap email from your own
  mail (Gmail / Outlook / mail app), no audio stored.
- **Desktop:** macOS system audio through ScreenCaptureKit (macOS 13+), per-source audio on every OS, Chrome
  extension pairs automatically through native messaging, team server under Settings > Advanced, automatic
  updates, signed installers built by CI for Mac (arm64, x64), Windows and Linux.
- **Extension:** no technical words or settings (tested); team server fields only under "For IT teams".
- **Website:** download buttons to GitHub Releases "latest" with stable file names, updated copy, still no
  technology words.

### v4 test results (2026-12-24)
| Suite | Result |
|---|---|
| Engine (`services/api`), incl. bot tests in imitation Meet/Teams/Zoom rooms with real Chromium | **431 passed, 5 skipped** |
| Desktop Rust (incl. sign-in end to end against a stand-in sign-in server, native messaging, updater config) / UI | **156 / 67 passed**, clippy clean |
| Dashboard / website / extension unit / extension end to end | **120 / 47 / 111 / 36 steps** |
| Against the real engine: `v4-flow.mjs`, `meetings-parity.mjs`, `companion-flow.mjs`, `extension-protocol.mjs`, `dashboard-pages.mjs` (19 pages) | **all PASS** |
| Linux release build: .deb and AppImage built, launched headless; native `pair` → `paired`; extension token limited to extension calls | **passed** |
| Real Linux audio capture, per-source tagging | **2/2 passed** |
| Real-model harness (`tests/e2e-real/harness.py`): real llama-server, Silero, the real bot in the imitation Meet room, espeak voices | **20 pass, 0 fail** for the plumbing; answer quality not graded because only a tiny random-weight model could run here |
| Windows `cargo check` / clippy (msvc) | passes; macOS ScreenCaptureKit code type-checked for both Mac targets in isolation |
| Workflows | YAML valid, actionlint clean |

### v4 not verified (needs Lohitt's machines and accounts)
- Real Google Meet, Teams and Zoom calls: every selector, the hidden-browser join, speaker indicators, the orb
  camera as others see it (`docs/testing/live-calls.md` is the checklist).
- Real Google, GitHub, Microsoft and Claude sign-ins (needs registered client IDs), real keychains, real calendars.
- Real models: answer, notes, doc and screen-description quality; Whisper word error rate
  (`harness.py --download light` runs it where Hugging Face is reachable).
- Anything on macOS or Windows: installers, signing, notarization, ScreenCaptureKit audio, native messaging
  registration, auto-updates (no signing key or release yet). The release workflow has not run on GitHub.
- A real Chrome loading the extension and pairing with the real app.

### v4 next steps for Lohitt
1. Push to GitHub, add the secrets listed in `docs/integrations/desktop.md` and `sign-in.md`, tag `v1.0.0`.
2. Register the Google, GitHub, Microsoft and Claude sign-in clients (`docs/integrations/sign-in.md`); Google's calendar
   scope needs Google's app verification before public launch.
3. Run `docs/testing/live-calls.md` on a Mac and a Windows laptop.
4. Publish the extension to the Chrome Web Store and add its ID to `LUMI_EXTENSION_IDS`; set the real
   GitHub owner in `apps/website/src/config.ts`.

---

## v3 summary: parity with Claude Meetings
Built from Anthropic's "Introducing Claude Meetings" announcement (https://claude.com/blog/claude-meetings);
the launch video itself could not be loaded from the build environment. Full mapping and API contract:
`docs/architecture/interfaces.md`, section "v3".

- Joins as a visible participant by default (`join_mode: auto`: participant on Meet/Teams links, listening on
  this computer otherwise) and posts a notice in chat: an AI assistant, keeps a transcript and notes, no audio.
- Answers in writing by default; spoken answers are opt-in.
- Builds docs and whiteboards live from the conversation ("Lumi, draft a plan…", "/doc", "/board"); people
  edit them on the meeting page (version-checked saves, "Ask Lumi to revise").
- Live notes and action items; people's edits are never overwritten.
- "Lumi, share a recap" / `/recap` / dashboard button posts notes and open action items before the call ends.
- A page per meeting (`/meetings/:id`): notes, action items, docs, whiteboard, transcript, answers; whole-page export.
- "Ask your meetings" (`/ask`): answers about past meetings with citations to the meeting and moment.
- Asks the owner before searching the web (once / this meeting / always / don't), from the desktop orb, the
  dashboard or the extension side panel.
- Outside guests: by default Lumi still posts its notice and takes notes but doesn't reply in the call;
  "stay out" skips such calls and leaves if a guest joins.
- Per-meeting choice on upcoming calendar events: ask me / join automatically / skip.

Not built: screen descriptions (Claude Meetings describes shared screens), organisation admin controls (Lumi
is a personal app), sending transcripts to other note-taking tools (also "coming soon" for Claude). Teammates
can edit docs only when the engine is self-hosted with the dashboard reachable to them; the desktop app keeps
everything on the owner's computer.

### v3 test results (2026-12-24)
| Suite | Result |
|---|---|
| Engine (`services/api`), incl. 31 new v3 tests and a "no audio stored" check | **286 passed, 5 skipped** |
| Dashboard / website / extension unit / extension e2e | **103 / 37 / 71 / 29 steps** |
| Desktop UI (vitest) / Rust | **39 / 93 passed** |
| Builds: dashboard, website (relative base), extension zip, desktop UI | **OK** |
| Against the real engine: `meetings-parity.mjs` (notes lock, action items kept, recap, doc + whiteboard with version conflict, web-search approval, guests notes-only, ask-your-meetings citations, calendar choice), `companion-flow.mjs`, `extension-protocol.mjs`, `dashboard-pages.mjs` (17 pages incl. every meeting-page tab and /ask) | **all PASS** |

### v3 not verified
- Same environment limits as v2 below (real Meet/Teams calls, real models, macOS/Windows installers).
- Doc/whiteboard and action-item quality with a real local model (tested with the stand-in model).
- Cross-meeting search on PostgreSQL + pgvector (written and unit-shaped; no database here).
- The desktop Settings > Meetings page was not checked visually (unit-tested and built).

---

## v2 summary
Lumi is now a desktop app that installs like any other: one download, no Docker, Python or scripts. The app
runs its own engine and language-model runtime, downloads its models on first launch with a progress
screen, sits on the screen edge as an animated orb, detects meetings (Zoom, Teams, Webex, Slack, Meet in a
browser, calendar) and asks "Hey, can I join in?" according to five permission levels plus per-app rules
and pause. It joins by listening on this computer (any app) or as a visible participant (Meet/Teams).
The website no longer mentions any technology.

### v2 test results (latest run)
| Suite | Result |
|---|---|
| Engine (`services/api`): companion policy, detections, calendar ICS, setup downloads (resume, checksum, cancel), llama.cpp runtime supervisor, built-in search fixtures, plus all earlier tests | **255 passed, 5 skipped** (+1 real llama.cpp test passing when its env is set) |
| Real llama.cpp `llama-server` (b13000) with a tiny generated model: chat, JSON, streaming, embeddings, shutdown | **passed** |
| Desktop Rust (detection logic, capture, sidecar env, settings) / UI (vitest) | **85 / 22 passed**, clippy clean, Windows target `cargo check` passes |
| Desktop real Linux tests: Meet window + Zoom process detection; system-audio + mic capture of real speech through PulseAudio | **2/2 passed** |
| Packaged Linux .deb (installed) and AppImage run under Xvfb: onboarding, download progress, detection -> "Can I join in?" bubble -> Join -> 50 s audio streamed, pause, tray | **passed (mock engine / real engine without models)** |
| Website (incl. "no technology words" test over rendered text, sources, HTML) / dashboard / extension unit / extension e2e | **27 / 52 / 62 / 28 steps** |
| Cross-component against the real engine: companion permissions + join + local listening (`tests/integration/companion-flow.mjs`), extension protocol, 11 dashboard pages | **all PASS** |

### v2 not verified (environment limits)
- macOS and Windows builds, installers, signing, notarization; macOS mic/screen permissions; Windows
  microphone attribution and WASAPI loopback; macOS captures the microphone only (no system audio yet) and
  has no bundled voice yet.
- Real model downloads (Hugging Face blocked here; model sizes approximate, hashes pinned on first download).
- Live web search through the built-in sources (DuckDuckGo/Wikipedia blocked here; fixture-tested).
- Real Zoom/Teams/Webex/Slack clients, real Google Meet, a real Chrome loading the extension.

### v2 next tasks
1. Push the repository to GitHub and run `desktop-release.yml` to produce macOS and Windows installers;
   test them on real machines (checklist in `docs/integrations/desktop.md`).
2. macOS system-audio capture (ScreenCaptureKit / Core Audio taps) and a bundled voice for macOS.
3. Pin model hashes in `models.json` after a first real download; publish download URLs in
   `apps/website/src/config.ts`.
4. Code signing certificates (Apple Developer ID, Windows Authenticode) so installs don't warn.

---

## v1 (MeetMind AI milestone) status, kept for reference

_Last updated: 2026-12-23. "Verified" means it ran in the build environment; "written, untested" means the
code exists but could not be run there._

The build environment had no GPU, could not download model weights (Hugging Face and the Ollama registry
were unreachable), could not reach Google Meet, Microsoft Teams or Debian's package mirrors, and could not
build macOS/Windows binaries. Those gaps are listed explicitly below.

## Test results (latest run)
| Suite | Command | Result |
|---|---|---|
| API unit + API + real-browser e2e (incl. real PostgreSQL 16 + pgvector, Redis, Silero VAD on real speech, Chromium bot in mock Meet/Teams rooms) | `make test-api` | **148 passed** |
| Website (demo state machine, local-server detection) | `cd apps/website && npm test` | **21 passed** |
| Dashboard (API client, live reducer, citations, settings) | `cd apps/dashboard && npm test` | **26 passed** |
| Extension unit (PCM, protocol, stream client, chat DOM, storage) | `cd apps/extension && npm test` | **52 passed** |
| Extension integration (built code in real Chromium, fake chrome.* runtime, fake backend) | `npm run test:e2e` | **21/21 steps** |
| Desktop shell + Rust | `npm test`, `cargo test`, `cargo clippy` | **11 + 27 passed, 0 warnings** |
| Extension protocol against the real backend (local and in Docker) | `tests/integration/extension-protocol.mjs` | **PASS** |
| All 11 dashboard pages against the real backend (local and in Docker) | `tests/integration/dashboard-pages.mjs` | **PASS** |
| Production builds: website, dashboard, extension zip, desktop .deb/.rpm/AppImage | `make build`, `tauri build` | **all built** |
| Docker: website image; API image (Ubuntu variant) with Postgres+pgvector, Valkey, real SearXNG; health checks | `make smoke` | **all healthy** |

## Acceptance criteria
| # | Criterion | Status |
|---|---|---|
| 1 | Beautiful functional website | **Done.** 12 sections, dark/light, labelled simulated demo + live mode against a local server |
| 2 | Working dashboard | **Done.** 11 pages, verified against the real backend |
| 3 | Buildable Chrome extension | **Done.** MV3 build + zip. *Not loaded in a real Chrome here* (only a headless shell was available) |
| 4 | Running backend | **Done.** Locally and in Docker with PostgreSQL/pgvector and Valkey |
| 5 | Local AI integration (Ollama) | **Written and contract-tested with mocked HTTP.** No real model could be downloaded here |
| 6 | Local speech recognition | **Partly verified.** Silero VAD ran on real speech; faster-whisper wrapper tested with a stub (no weights) |
| 7 | Local speech synthesis | **Partly verified.** espeak-ng voice end to end; Piper CLI contract tested with a stub (no voice files) |
| 8 | SearXNG integration | **Verified** against a real SearXNG container (JSON API, history, cache); its upstream engines were unreachable, so 0 results |
| 9 | Contextual answers with sources | **Verified with a stand-in model**: ranking, citations, grounding check, "My take:" separation |
| 10 | Google Meet extension workflow | **Verified up to the browser boundary**: protocol against the real backend, content script against a Meet replica. Real `tabCapture` and meet.google.com untested |
| 11 | Honest assessment of independent bot participation | **Done**: `docs/integrations/google-meet-bot.md`; bot works in the Meet replica |
| 12 | Desktop build pipeline | **Linux built and run** (.deb/.rpm/AppImage). macOS/Windows: CI workflow written, untested |
| 13 | Teams assessment and implementation | **Done as far as supported**: `docs/integrations/teams.md`; guest-join driver tested in a Teams replica only |
| 14 | Docker deployment | **Done**: Compose with health checks, Caddy HTTPS profile, GPU and smoke overlays |
| 15 | Automated tests | **Done**: ~300 tests + integration scripts + CI (`.github/workflows/ci.yml`) |
| 16 | Complete documentation | **Done**: README, deployment/backups, architecture, API, integrations, security |
| 17 | Open-source licensing docs | **Done**: LICENSE, THIRD_PARTY_LICENSES, MODELS, VOICES, SBOMs (`docs/licensing/sbom`) |

## Completed features
- Agents: coordinator + listening, transcription, context, intent, research, answer, translation, voice,
  memory, summary; each step logged to the activity monitor.
- Response policies: auto, suggest-for-approval, never interrupt; per meeting and in settings.
- Research: SearXNG, dedupe, ranking, trafilatura extraction, optional JS rendering, cache (memory or
  Valkey/Redis), search history, never-invented citations.
- Memory: per-meeting transcript, rolling notes, semantic memory (pgvector or JSON fallback), Q&A,
  participants, summaries with topics, decisions and action items; deletion and retention controls.
- Auth: admin password sessions + API token, login rate limit, secrets redacted from logs.
- Extension: consent gate, REC indicators, offscreen tab capture with playback, PCM16 streaming with
  reconnect, side panel, chat reading/posting via backend commands, optional speak-into-call.
- Desktop: tray, sidecar supervision, Ollama start/pull, Docker mode, audio devices, autostart.

## In progress / next tasks
1. Run on a machine with real models: `docker compose up -d`, then a real Google Meet with the extension
   (manual checklist in `docs/integrations/google-meet-extension.md`).
2. Load the extension in a full Chrome/Chromium and exercise `chrome.tabCapture`.
3. Run the desktop release workflow on GitHub to produce and test macOS and Windows installers; set up
   signing/notarization secrets.
4. Build the Debian-based API image on a network that reaches deb.debian.org.
5. Speaker diarization or caption-based speaker names (currently "Participant").
6. A supported Teams calling bot (Graph) for tenants that can grant admin consent.
7. Publish the repository and replace the placeholder GitHub URL in `apps/website/src/config.ts`.

## Blocked here (environment, not code)
- Model weights (Hugging Face, Ollama registry), Google/Microsoft meeting services, Debian mirrors and
  Playwright's browser CDN were blocked by the build environment's network policy.
- No macOS/Windows hosts, no GPU, no audio devices, no system tray host.

## Known limitations
- The participant bot relies on browser automation: may conflict with platform terms, breaks when the UI
  changes, needs host admission, may be refused by Google. The extension is not a participant.
- Extension voice into the call is experimental and must be enabled before joining.
- No column-level encryption of stored transcripts (use disk encryption on the host).
- The API Docker image includes GPL components (espeak-ng inside Piper, FFmpeg inside PyAV wheels);
  offer their source when redistributing the image.

# Lumi (formerly MeetMind AI): project status

_Last updated: 2026-12-24 (v3: works like Claude Meetings)._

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

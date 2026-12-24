# Lumi for Google Meet (Chrome extension)

A Manifest V3 extension that runs Lumi, your meeting companion, inside **your own Google Meet tab** (Mode A).
When a call starts it asks "Hey, can I join in?" (following your Lumi join settings), captures the meeting
audio of that tab, streams it to **your own Lumi backend** (the desktop app or your server), and shows the live
transcript, cited answers, suggestions and the final summary in Chrome's side panel.

It is **not** a meeting participant. Nobody in the call sees it, unless it types into the Meet chat for
you (after your approval, or automatically if you pick the Auto policy) or you enable the experimental
"Speak into the call" option.

| Asking to join | Live side panel |
|---|---|
| ![Popup asking "Hey, can I join in?"](screenshots/popup-join-prompt-dark.png) | ![Side panel during a session](screenshots/sidepanel-live-dark.png) |

How it works, and its limits: [`docs/integrations/google-meet-extension.md`](../../docs/integrations/google-meet-extension.md).

## Install (load unpacked)

```bash
cd apps/extension
npm install
npm run build          # typecheck (strict) + build dist/ + meetmind-extension.zip
```

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** and pick `apps/extension/dist`.
3. Pin Lumi in the toolbar.

Requires Chrome (or Chromium) 116 or newer.

## Configure

There is nothing to set up for normal use. The extension pairs with the Lumi app on this computer by itself
through Chrome native messaging (host `ai.lumi.desktop`, contract v4 "Extension pairing"): on install, on browser
start and whenever the side panel opens it asks the host for the app's local address and an extension-only key,
and keeps them in `chrome.storage.local`. People only ever see "Connected to Lumi", "Lumi is starting…" or "Open
Lumi on this computer" (with **Get Lumi** when the app is not installed). The stable extension ID comes from the
`key` in `manifest.json` and is written in [`EXTENSION_ID`](EXTENSION_ID); the store upload zip leaves the key out
(the Chrome Web Store assigns its own ID). The UI never shows technical words (unit and end-to-end tests check it).

Options:

| Setting | Default | Notes |
|---|---|---|
| For IT teams: team address and access code | empty | Only for a shared Lumi run by an IT team. Empty means Lumi on this computer. A non-local address makes Chrome ask for permission to reach it. The code stays in `chrome.storage.local`. |
| Assistant name | `Lumi` | Existing installs that still had the old default `Nova` are moved to `Lumi` on update. |
| Response policy | Suggest | **Auto**: answers are posted automatically. **Suggest**: answers wait in the side panel for your approval. **Never interrupt** (`silent`): transcription and answers to what you ask in the side panel only. |
| Chat replies | on | Allow answers to be typed into the Meet chat (by policy or approval). |
| Voice replies | off | Answers are spoken on your speakers. |
| Include my microphone | off | Tab audio does not contain your own voice. Turning this on mixes your microphone in; grant access once with the button that appears. |
| Speak into the call (experimental) | off | Everyone in the call hears the assistant. Enable before joining, then reload Meet. |
| Theme | System | Dark, light or follow the system. |

For a team address, **Check** reports whether it answers and whether the access code is accepted.

**Describe the screen** (side panel, while live) takes a picture of the meeting tab with
`chrome.tabs.captureVisibleTab`, sends it to `POST /api/meetings/{id}/screen` and asks Lumi what is on it; Lumi
also asks for a picture by itself (`capture_screen`) when someone says "Lumi, what's on the screen?".

## Use

1. Join a meeting on `meet.google.com`. The toolbar badge shows `MEET` once the call is detected.
   With a backend that has the v2 companion endpoints, the call is also reported to it
   (`POST /api/companion/detections`, source `extension`). If the Lumi desktop app does not answer within a
   few seconds, the badge turns to `?` and the popup / side panel ask **Hey, can I join in?** with **Join** and
   **Not now** (Join still needs the consent checkbox). With "Join without asking" / "Join quietly" settings
   the extension starts by itself only in a meeting you already confirmed in this browser session; otherwise
   it asks. Details: the integration doc.
2. Or click the Lumi icon yourself. Tell the participants the meeting is transcribed, tick
   **I have told participants this meeting is transcribed** and press **Start transcription**.
   (The checkbox is never ticked for you; it is asked once per meeting.)
3. The badge turns to `REC` and a small "Lumi is transcribing" indicator with a Stop button appears in the
   Meet page. Open the **side panel** for the live transcript, answers with numbered sources, suggestions
   (Post in chat / Speak / Dismiss) and an ask box.
4. Press **Stop** (popup, side panel or the in-page indicator). The summary appears in the side panel with a
   link to the meeting in the dashboard. Closing the tab, leaving the call or navigating away also stops.

Start from the toolbar popup: Chrome only allows tab capture after you invoke the extension on that tab.

## Permissions

| Permission | Why |
|---|---|
| `tabCapture` | Capture the audio of the Meet tab you start Lumi on (after you click Start). |
| `offscreen` | An offscreen document holds the audio capture and the WebSocket (service workers cannot use media APIs). |
| `storage` | Settings (`local`) and the live session state (`session`, cleared when the browser closes). |
| `sidePanel` | The live side panel. |
| `activeTab` | Tab capture requires that you invoked the extension on the tab. |
| `scripting` | Inject the content script into Meet tabs that were open before install, and register the optional "Speak into the call" script only while it is enabled. |
| `nativeMessaging` | Pair with the Lumi app on this computer (host `ai.lumi.desktop`): it hands over the local address and an extension-only key, so there is nothing to type. |
| `https://meet.google.com/*` | Detect the call, read the chat panel, type approved replies, show the indicator. |
| `http://localhost/*`, `http://127.0.0.1/*` | Reach a local backend. |
| optional `<all_urls>` | Requested at runtime only for the single origin of a non-local backend URL you save. |

## Privacy

- Audio, chat messages and participant names go only to the backend URL you configure. No analytics, no
  third-party requests, no remote code (everything, including the AudioWorklet and fonts, is bundled).
- Capture starts only after your explicit Start and consent confirmation, and stops when you stop, leave
  the call, navigate away or close the tab.
- The extension never posts into the meeting on its own: chat replies are typed only when the backend sends
  a `send_chat` command, which it does only with the Auto policy or after you approve a suggestion.
- Respect the law and your organisation's rules on recording, and Google's terms. Tell people before you
  transcribe them.

## Development

```bash
npm run typecheck      # tsc --strict
npm test               # vitest unit tests
npm run build          # dist/ + meetmind-extension.zip
npm run test:e2e       # builds dist-test/ and runs the integration test (see below)
npm run smoke          # static manifest / no-remote-code checks + real unpacked load if the browser supports it
npm run icons          # re-render public/icons from packages/ui/app-icon.svg (and copy the mascot orb)
```

Layout:

```
manifest.json            MV3 manifest template (version from package.json)
scripts/build.mjs        Vite build: pages + module service worker, IIFE content/main-world/worklet bundles
src/background/          service worker: state owner + message relay, session lifecycle, badge
src/offscreen/           offscreen document: tab capture, AudioWorklet pipeline, WebSocket
src/audio/               PCM helpers and the AudioWorklet processor (16 kHz mono PCM16 LE, 250 ms frames)
src/content/             Meet content script, Meet DOM helpers, recording pill, MAIN-world mic hook
src/content/meetSelectors.ts   every Meet selector, with fallbacks
src/shared/              protocol, typed messages, settings, feed reducer, backoff, stream client, REST client,
                         companion.ts (join prompt decisions, badge)
src/popup, sidepanel, options, permission   React 19 + Tailwind v4 pages using packages/ui tokens
src/ui/JoinPrompt.tsx     the "Hey, can I join in?" card (popup and side panel)
tests/unit/              vitest
tests/e2e/               fake backend, integration harness, smoke test
screenshots/             UI screenshots produced by the integration test
```

### Tests and what they cover

- **Unit** (`tests/unit`): downsampling and PCM16 conversion with sine waves, protocol builders and parser,
  feed reducer, backoff, the WebSocket client (buffering, reconnect, fatal close codes, probe), settings
  storage with a mocked `chrome.storage`, the REST client, and Meet chat parsing/typing against a copy of
  the backend's Meet mock page (`tests/fixtures/meet-mock.html`), the join-prompt decisions and badge, the
  companion endpoints and the settings migration (62 tests).
- **Integration** (`tests/e2e/run.mjs`): a fake backend (HTTP + WebSocket per the contract) and a test build
  (`dist-test`, which also matches `http://127.0.0.1/*` and can feed a synthetic tone instead of tab
  capture). The Chromium in CI is `chrome-headless-shell`, which cannot load extensions, so the harness runs
  each extension context (service worker, offscreen document, popup, side panel, options, content script)
  as a page with a fake `chrome.*` runtime that routes messaging and storage between them. Everything else
  is the real built code in real Chromium: AudioWorklet resampling, WebSocket streaming, content script on
  the Meet mock page, React UI. 28 steps, including the "Can I join in?" flow against the fake backend's
  companion endpoints (off by default in the fake, so the classic flow is also tested against a backend
  without them).
- **Smoke** (`tests/e2e/smoke.mjs`): static checks of `dist/`, then a real unpacked load with Playwright when
  `CHROMIUM` points to a full Chromium/Chrome build (reported as skipped otherwise).

Not automated: `chrome.tabCapture` itself (it needs a click on the toolbar icon) and the real
meet.google.com DOM. Test those manually before a release (see the integration doc).

### Dependencies

Runtime (bundled): `react`, `react-dom` (MIT), `lucide-react` (ISC), `@fontsource-variable/inter` and
`@fontsource-variable/jetbrains-mono` (SIL OFL 1.1).
Build/test only: `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `vitest`, `jsdom`, `ws`,
`fflate`, `@types/*` (MIT), `typescript`, `playwright-core` (Apache-2.0).

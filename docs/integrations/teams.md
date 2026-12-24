# Microsoft Teams: Lumi as its own participant

**Status (v4): browser route implemented and tested end to end against the bundled Teams-style room
(`services/api/app/meetings/mock/teams.html`), never against teams.microsoft.com from the build machine
(the network there blocks it). No Graph bot is implemented; see `official-routes.md`.**

Code: `services/api/app/meetings/teams.py` (link handling), `browser.py` (shared flow, documented in
`google-meet-bot.md`), `selectors/teams.json`.

## How Lumi joins
- `teams.microsoft.com/l/meetup-join/...` links get the web-client parameters (`anon=true`,
  `msLaunch=false`, `suppressPrompt=true`, …) so the "open the app" launcher is skipped; if it still shows,
  Lumi presses **Continue on this browser** (`[data-tid="joinOnWeb"]`).
- Name box `[data-tid="prejoin-display-name-input"]` gets exactly "Lumi" (the configured bot name);
  camera (`[data-tid="toggle-video"]`) and microphone (`[data-tid="toggle-mute"]`) switches are turned on;
  **Join now** (`[data-tid="prejoin-join-button"]`).
- Lobby text "Someone in the meeting should let you in soon" → `waiting_admission`, up to
  `bot.admission_timeout_s`.

## Outcomes and in-call handling
Same flow and events as Google Meet (`google-meet-bot.md`), with Teams texts:

| Page shows | Outcome / event |
|---|---|
| "Sorry, but you were denied access to the meeting" | `declined` |
| "Your organization doesn't allow …", "Sign in to join this meeting", "Anonymous users can't join" | `auth_required` (tenant blocks anonymous join) |
| "We couldn't find this meeting" | `failed:invalid_link` |
| "This meeting has ended" before admission | `ended` |
| "You've been removed from this meeting" | `removed` |
| "The meeting has ended", "Your call ended" | `ended` |
| "Reconnecting", "We're having trouble connecting" → "We couldn't reconnect" | `network_lost` → `rejoining` (3 in 5 min) |
| "… muted you", microphone button turning to "Unmute" | `muted_by_host` |

Active speaker: `[data-tid="voice-level-stream-outline"]` with `vdi-frame-occlusion` on a
`[data-cid="calling-participant-stream"]` tile; names from `[data-tid="participant-name"]`; count from the
People button; shared screen from `[data-cid="calling-screen-share"]`. Chat: `[data-tid="ckeditor"]`
(Shift+Enter for line breaks), messages `[data-tid="chat-pane-message"]`.

## What needs enterprise permissions
- Anonymous join can be disabled tenant-wide or per meeting (→ `auth_required`, Lumi listens on this
  computer instead); guest chat can be disabled.
- The Graph calling-bot route needs a Microsoft 365 tenant, an Azure bot registration and tenant **admin
  consent**; details in `official-routes.md`.

## Not verified against the real site
All selectors and texts in `selectors/teams.json` (version `2026.12.24-1`) are best current knowledge:
the data-tid values of the new Teams web client and light-meetings guest page, the speaking-outline class,
the roster count element, the screen-share container, host-mute and network texts in every language, and
whether Teams admits the new headless mode. The self-check reports missing hooks as `platform_changed`.

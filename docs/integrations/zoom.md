# Zoom: Lumi as its own participant (web client)

**Status (v4): implemented and tested end to end against the bundled Zoom-style room
(`services/api/app/meetings/mock/zoom.html`), never against zoom.us from the build machine (the network
there blocks it).** Code: `services/api/app/meetings/zoom.py`, `browser.py` (shared flow, see
`google-meet-bot.md`), `selectors/zoom.json`.

## Links
`parse_zoom_link()` turns these into the web client `https://app.zoom.us/wc/join/<id>?pwd=…`:

| Link | Result |
|---|---|
| `https://zoom.us/j/<id>?pwd=…`, `https://<company>.zoom.us/j/<id>?pwd=…`, `zoom.us/j/<id>` | web client with the passcode |
| `/s/<id>`, `/w/<id>?tk=…&pwd=…` (webinars), `/wc/join/<id>`, `/wc/<id>/join` | web client (`tk` kept) |
| `https://<company>.zoom.us/my/<name>` (personal link, no numeric ID) | opened as is; Lumi presses "Join from your browser" |
| `*.zoomgov.com/j/<id>` | `https://<same host>/wc/join/<id>` |
| `zoommtg://…` (desktop-app protocol) | **not supported** (`detect_platform` → `unknown`, so the companion listens on this computer) |

A `uname` parameter is dropped: the display name is always the configured bot name ("Lumi").
`detect_platform()` returns `zoom`, and `companion.BOT_PLATFORMS` includes Zoom, so with `join_mode: auto`
Zoom links join as a participant.

## Join flow
1. Launcher page → **Join from your browser** (`a[web_client]`), a cookie banner is answered with its
   reject/necessary-only button (`#onetrust-reject-all-handler`); Lumi never accepts optional cookies.
2. Pre-join: name `#input-for-name` = "Lumi"; passcode `#input-for-pwd` filled from the link's `pwd` when
   Zoom asks (also after Join on some versions); **Start Video** on; **Join**
   (`button.preview-join-button`).
3. Zoom may show its terms prompt for browser guests (`#wc_agree1` "I Agree"); Lumi presses it as part of
   joining, like a guest clicking Join.
4. "Please wait for the host to start this meeting" and the waiting room ("Please wait, the meeting host
   will let you in soon") → `waiting_admission` with matching details, up to `bot.admission_timeout_s`.
5. In the call: **Join Audio by Computer** (`button.join-audio-by-voip__join-btn`), so Lumi's injected
   microphone is the call's audio; video on.

Zoom's web client decodes audio itself and plays it through WebAudio, not through a WebRTC track, so for
Zoom `js/inject.js` also taps audio where it reaches the speakers (`AudioNode.connect` to the destination),
in addition to the WebRTC tap.

## Outcomes
| Page shows | Outcome |
|---|---|
| "This meeting is for authorized attendees only", "Sign in to join" | `auth_required` |
| Passcode box and no `pwd` in the link | `failed:passcode_required` |
| "Passcode wrong", "Incorrect passcode" | `failed:passcode_wrong` |
| "Invalid meeting ID" | `failed:invalid_link` |
| "The host has removed you from the waiting room" | `declined` |
| "This meeting has been ended by host" (before admission) | `ended` |
| "The host has removed you from this meeting" (in the call) | `removed` |
| "Reconnecting", "Unable to connect to the meeting" | `network_lost` → `rejoining` |
| "The host muted you", or the meeting mutes Lumi on entry and does not let it unmute itself | `muted_by_host` |

Active speaker: `.gallery-video-container__video-frame--active` / the speaker-view name; participants:
gallery tile names and `.participants-item__display-name`, count `.footer-button__number-counter`; shared
screen: `#sharee-container canvas`; chat: `.chat-rtf-box__editor-outer [contenteditable]`, messages
`.new-chat-message__container`. Leave: `button.footer__leave-btn` then **Leave Meeting**.

## Why not the Meeting SDK
See `official-routes.md`: since 2 March 2026 a Meeting SDK app joining meetings outside its own account
needs Zoom's app review and an OBF/ZAK token tied to a Zoom user who is in the meeting. The web-client route
needs no Zoom app, but depends on the host allowing browser joins and admitting Lumi.

## Not verified against the real site
All selectors and texts in `selectors/zoom.json` (version `2026.12.24-1`), including the class names, the
terms prompt, "Join Audio by Computer", the WebAudio output tap (whether Zoom's current web client plays
audio that way), the active-speaker classes, the passcode-after-Join variant, webinar `tk` links, zoomgov
web-client hosts, and whether Zoom accepts the new headless mode.

# Google Meet: Lumi as its own participant

**Status (v4): implemented. Tested end to end against the bundled Meet-style room
(`services/api/app/meetings/mock/meet.html`), never against meet.google.com from the build machine (the
network there blocks Google Meet).** See "Not verified" at the end.

Code: `services/api/app/meetings/google_meet.py` (URL handling), `browser.py` (the flow shared by all
platforms), `selectors/google_meet.json` (every selector and text cue), `js/inject.js` (microphone, audio
tap, page helpers), `orb.py` (Lumi's camera clip). Tests: `services/api/tests/test_meeting_bot_v4.py`,
`test_meeting_bot_units.py`, `test_e2e_browser.py`.

## How Lumi joins
1. The engine starts the user's Chrome or Edge (desktop app; `MA_BROWSER_EXECUTABLE` overrides it) or the
   bundled Chromium (server) in the **new headless mode** (`bot.headless`, default `true`; `false` shows a
   window and falls back to headless when the machine has no display). Each run gets a fresh, empty
   profile in `<data dir>/bot/profiles/run-*`, deleted when Lumi leaves. A dedicated signed-in profile made
   with `python -m app.tools.login google` is used instead when it exists.
2. Flags: fake media devices (`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`), the
   camera plays `<data dir>/bot/lumi-orb-v1-640x360.y4m` (`--use-file-for-fake-video-capture`, a 5 s loop
   of the violet orb drawn from `packages/ui/mascot.svg`, generated once, ~26 MB raw video), autoplay without
   a gesture, no first-run/default-browser UI, no background throttling, mock keychain. The new headless
   mode reports "HeadlessChrome" in its user agent; Lumi presents the browser's normal user agent instead.
3. It opens the link with `hl=en`, types the name **exactly the configured bot name (default "Lumi")**,
   turns the camera and microphone on if the pre-join screen shows them off, and presses *Ask to join*
   (or *Join now*).
4. In the lobby it reports `waiting_admission` and waits up to `bot.admission_timeout_s` (default 600 s).
   It never bypasses admission.
5. After admission it runs a **self-check** of the selectors (chat, leave, participant list,
   speaker/caption hooks). Missing groups are published once as `on_event("platform_changed",
   {"platform", "missing", "selectors_version"})`.

The join notice in chat (that Lumi is an AI assistant taking notes and keeps no audio) is posted by the
session, not the bot.

## Join outcomes (v4 contract)
| Page shows | Outcome | Session should |
|---|---|---|
| In the call | `joined` | run |
| "Asking to be let in" | `waiting_admission` (status) | wait |
| "Someone in the call denied your request" | `declined` | stay out, tell the user |
| "You need permission to join", "Sign in to join" | `auth_required` | listen on this computer |
| "Check your meeting code" | `failed:invalid_link` | fall back |
| "You can't join this video call" | `failed:blocked` | fall back |
| "No one responded to your request", or the admission timeout | `failed:admission_timeout` | fall back |
| "This meeting has ended" | `ended` | nothing to do |
| Browser could not start / page did not load / no join screen | `failed:browser_launch`, `failed:page_load`, `failed:prejoin_not_found`, `failed:join_button_not_found` | fall back |
| A robot check (CAPTCHA) or the site's error page instead of the join screen | `failed:verification`, `failed:site_error` | fall back |

`JoinError.outcome` carries the outcome, `JoinError.fallback` says whether local listening is the right
fallback, and `bot.outcome` holds the current one.

## In the call
| Situation | Detection | Behaviour |
|---|---|---|
| Host removes Lumi | "You've been removed from the meeting" | `on_event("removed")`, ends with outcome `removed` |
| Call ends | "The call has ended", "Return to home screen", or the call controls gone for 10 s | ends with `ended` |
| Network drop | "You lost your network connection", "Trying to reconnect", browser offline | `on_event("network_lost")`; if it lasts `network_grace_s` (30 s) or a "disconnected" screen shows, Lumi reloads the link and joins again: `on_event("rejoining", {"attempt", "reason"})`, then `rejoined`. At most 3 rejoins in 5 minutes, then outcome `failed:network`. The meeting status is not changed while reconnecting. |
| Host mutes Lumi | "… muted you" toast, or the microphone button turns to "Turn on microphone" without Lumi doing it | `on_event("muted_by_host")` once; `speak()` returns 0 without playing; the session answers in chat |
| Alone | participant badge shows 1 for `bot.alone_timeout_s` (120 s) | leaves: "Everyone else left, so Lumi left too" |
| Long meeting | `bot.max_duration_h` (8 h) | leaves |
| Active speaker | the speaking ring on a participant tile (`.Oaajhc`, `.HX2H7`, `.wEsLMd`, `.OgVli`) | `on_speaker(name, start, None)` when someone starts and `on_speaker(name, start, end)` when they stop (seconds since join) |
| Participants | names on the tiles and in the People panel when open | `on_participants(names)` on change, Lumi excluded |
| Screen share | the "(Presentation)" tile's video | `screenshot_shared_screen()` returns a PNG of that tile only, `None` when nobody presents |

Chat messages from others arrive through `on_chat`; Lumi's own messages are not echoed; history from
before the join is ignored; chat text is excluded when the page is read for "ended"/"removed" cues.

## Rules Lumi keeps
- It never bypasses the waiting room, admission, sign-in or any other access control.
- Its name is the configured bot name and its notice says it is an AI assistant.
- No audio is stored.

## Feasibility, honestly
| Question | Answer |
|---|---|
| Is there an official way for a bot to listen **and speak** in Meet? | No. See `official-routes.md` (Meet REST API, Meet Media API). |
| Does browser automation work? | It can. It depends on Meet's web UI (selectors versioned in one file with fallbacks in several languages) and on Google accepting the browser and the meeting allowing guests. |
| Terms of service | Automated access may conflict with Google's terms or a Workspace admin's policy. Use it in meetings you own or where the host agrees. |
| Reliability | Google can refuse automated or headless browsers ("You can't join this video call" → `failed:blocked`). `bot.headless: false` (a visible window) and a signed-in dedicated profile can help; nothing guarantees it. |

## Not verified against the real site
Everything in `selectors/google_meet.json` (version `2026.12.24-1`) is best current knowledge, not
re-checked against meet.google.com: aria-labels and texts in all languages, the speaking-indicator classes,
the participant-count badge (`div.uGOf1d`), the presentation tile, the host-mute toast wording, the
network banners, whether Meet accepts the new headless mode, and whether the fake camera clip is shown as
Lumi's video. The self-check and `platform_changed` event exist so a break shows up on the first real call.

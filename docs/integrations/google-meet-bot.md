# Google Meet: independent AI participant (Mode B) - assessment

**Status: implemented, experimental. Tested only against the bundled Meet-style test room.**

## What it does
A dedicated Chromium (Playwright) opens the meeting link, enters the bot's name, presses *Ask to join*
and **waits for the host to admit it**. In the call it receives other participants' audio through an
injected WebRTC tap, transcribes it, answers when addressed, posts in chat and speaks through a
synthetic microphone. Its camera shows "Nova (AI assistant)" and it posts a greeting that says it is an
AI assistant. Code: `services/api/app/meetings/google_meet.py`, `browser.py`, `js/inject.js`.

## What it never does
- It never bypasses the waiting room, admission, sign-in or any other access control. If the host does
  not admit it within `MA_JOIN_TIMEOUT_S`, the attempt fails and says so.
- It never hides that it is an AI.

## Feasibility, honestly
| Question | Answer |
|---|---|
| Is there an official Google API for a bot that listens and speaks in Meet? | **No** general-purpose one. The **Meet Media API** (developer preview) gives real-time media to apps, but needs Google Cloud setup, OAuth consent and enrolment of the participants' organisations, and does not let an app speak. The **Meet REST API** gives transcripts/recordings after the meeting (Workspace editions). **Meet add-ons** run inside the Meet UI of a participant. |
| Does browser automation work? | It can. It depends on Meet's web UI (selectors kept in one file with fallbacks), on Google accepting the automated browser, and on the meeting allowing guests or the bot's account. |
| Terms of service | Automated access may conflict with Google's terms or a workspace admin's policy. Use it only in meetings you own or where the host agrees, with a **dedicated** bot account (`python -m app.tools.login google`). |
| Reliability | Google can show "You can't join this video call" to automated browsers. Headed Chromium on Xvfb (the Docker default) and a signed-in bot account help; nothing guarantees it. UI changes will break selectors until updated. |
| Speaker names | Meet mixes audio into a few streams, so spoken lines are labelled "Participant". Chat lines carry names. |

## Recommended mode
For most people the **Chrome extension (Mode A)** is the better default: it runs in your own Meet
tab with your own account, needs no bot admission, and only captures audio after you consent. See
`google-meet-extension.md`. Mode A is not a participant: others only hear the assistant if you enable
the experimental "speak into the call" option before joining.

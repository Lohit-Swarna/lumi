# Google Meet: the Chrome extension (Mode A)

MeetMind can join a Google Meet call in two ways:

- **Mode A: the Chrome extension** (`apps/extension`). The assistant runs inside the user's own Meet tab.
  It listens to what that tab plays and works through the user's own account. This document covers it.
- **Bot mode** (`services/api/app/meetings/google_meet.py`): the backend drives its own browser that joins
  as a separate participant.

## Mode A is not a participant

The extension does not join the meeting. There is no extra tile, name or seat, and the UI never claims
otherwise. Other people see the assistant only when:

- it types an answer into the Meet chat **from the user's account** (after the user approves a suggestion, or
  automatically when the user picked the Auto policy), or
- the user enabled the experimental **Speak into the call** option, which mixes the assistant's voice into the
  user's own microphone.

Because others cannot see that the meeting is transcribed, the extension asks the user to confirm, before
the first capture in each meeting, that they have told the participants. The checkbox is never pre-ticked.
While capturing, the toolbar badge reads `REC` and a small indicator with a Stop button is shown in the Meet
page (to the user only).

## How it works

```
 Meet tab (meet.google.com)                      Extension                                 Backend (yours)
 ---------------------------                     ---------                                 ---------------
 content script  --meet/state, chat------------> service worker --POST /api/extension/sessions-->
   reads call state, title, participants,          state owner, relay,
   chat messages (div[data-message-id])            chrome.storage.session
   types approved replies into the chat  <--send_chat--  |
   recording indicator                              |  tabCapture.getMediaStreamId(tab)
                                                    v
 tab audio ---------------------------------> offscreen document (USER_MEDIA)
                                               getUserMedia(chromeMediaSource: tab)
                                               -> speakers (the user keeps hearing the call)
                                               -> AudioWorklet: mono, 16 kHz, PCM16 LE, 250 ms
                                               -> WebSocket  ==binary frames + JSON==>  WS /api/extension/sessions/{id}/stream?token=
                                               <== events: segment, suggestion, summary, send_chat, speak ...
 side panel (React) <---- chrome.storage.session feed (transcript, answers, activity, summary)
```

1. **Detection.** The content script considers the user in a call when the URL has a meeting code
   (`abc-defg-hij`) and the "Leave call" button is visible. It reports the title (when Meet shows one) and
   participant names where the DOM exposes them. The badge shows `MEET`.
2. **Start.** From the toolbar popup (this is the "invocation" Chrome requires for tab capture), after the
   consent checkbox: the service worker creates the session with
   `POST /api/extension/sessions {meeting_url, title, bot_name, response_policy, voice_replies, chat_replies, language?, translate_to?}`,
   gets a tab-capture stream id with `chrome.tabCapture.getMediaStreamId({targetTabId})`, and starts the
   offscreen document.
3. **Audio.** The offscreen document opens the tab stream, routes it back to the speakers (tab capture mutes
   the tab otherwise), and feeds an AudioWorklet (bundled, no remote code) that mixes to mono, downsamples to
   16 kHz with a box filter, converts to signed 16-bit little-endian and posts 250 ms frames (8000 bytes)
   that go to the WebSocket as binary frames.
4. **Events.** Server events are reduced into a feed kept in `chrome.storage.session`; the side panel renders
   it. `suggestion` cards offer Post in chat / Speak / Dismiss, sent as `{"type":"approve"|"dismiss"}` on the
   stream (REST fallback after the stream closed). The ask box sends `{"type":"ask"}`.
5. **Chat.** A MutationObserver on the Meet page reads new `div[data-message-id]` messages (sender from the
   message group header) and sends `{"type":"chat"}` for messages not written by the user. History from
   before the session is skipped. On `send_chat` the content script opens the chat panel if needed, types the
   text into the composer, presses Enter, and reports `{"type":"chat_sent"}`; its own messages are not
   forwarded back.
6. **Voice.** On `speak` the WAV plays in the offscreen document (the user hears it). With Speak into the call
   enabled it is also injected into the outgoing microphone (below).
7. **Stop.** `{"type":"stop"}` is sent after the last buffered audio; the backend finalises, sends `status`
   ended and `summary`, and the side panel shows the summary with a link to
   `${dashboard}/meetings/{id}`. Closing the tab, navigating away or leaving the call (Leave button gone for
   5 seconds) also stops the session.

### Robustness

- MV3 service workers are stopped when idle. The offscreen document owns the audio and the WebSocket and
  survives worker restarts; session state and the feed are persisted in `chrome.storage.session`, and on
  restart the worker checks that the offscreen document still runs the session.
- WebSocket reconnects with exponential backoff (0.5 s to 10 s, jitter) and buffers up to 5 seconds of audio
  (oldest dropped first) plus pending control messages. After repeated handshake failures it probes
  `GET /api/meetings/{id}` to tell "backend down" (keeps retrying, red banner) from "token rejected" (stops
  and asks for the token) or "session gone".
- Errors are shown in the popup and side panel: backend unreachable, API token rejected (401), tab capture
  refused, microphone not granted.

## Honest limitations

- **Not a participant.** Mode A only hears what your tab plays and acts through your account. If you close
  the tab or leave, it stops. Use bot mode when you want an independent assistant in the call.
- **Your own voice is not in tab audio.** Tab capture records the other participants. Enable "Include my
  microphone" to mix your microphone in. Chrome cannot show a permission prompt from an offscreen document,
  so you grant microphone access once from the options page (or `permission.html`); the grant belongs to the
  extension origin and then applies to the offscreen document.
- **Speaker names.** Tab audio is one mixed stream; speaker attribution depends on the backend's diarisation,
  not on Meet.
- **Speak into the call is experimental.** A MAIN-world script, registered with
  `chrome.scripting.registerContentScripts` only while the option is on, wraps
  `navigator.mediaDevices.getUserMedia` on meet.google.com so the microphone track Meet sends is a mix of your
  real microphone and an AudioContext node where the assistant's speech is played. Limits:
  - it must be enabled **before joining** (reload the Meet tab after enabling), because Meet acquires the
    microphone when the call starts;
  - when you mute in Meet, the assistant is muted too (same track);
  - the AudioContext may start suspended until you interact with the page (autoplay policy), so the
    microphone could be silent until your first click (normally the "Join" click);
  - Meet may change how it acquires audio at any time and break this;
  - when the option is off, the script is not registered and Meet is untouched.
- **Chat posting depends on Meet's DOM.** Reading and typing use the selectors in
  `apps/extension/src/content/meetSelectors.ts` (English UI labels first, structural fallbacks second). Google
  changes Meet's markup without notice; when it does, update that one file. Chat may also be disabled for
  participants by the host.
- **Tab capture needs a user gesture.** Start from the toolbar popup on the Meet tab. Starting from the side
  panel alone can fail with "extension has not been invoked"; the UI then says to use the toolbar icon.
- **One session at a time** across tabs.
- **Respect consent and policy.** Tell participants before transcribing, follow your organisation's rules and
  local law on recording, and Google's terms of service.

## What was tested, and how

| Area | How | Real? |
|---|---|---|
| Downsampling, PCM16 conversion, framing | vitest with sine waves (48 kHz and 44.1 kHz to 16 kHz, levels, chunk invariance) | unit |
| Protocol builders/parsers, feed reducer, settings, REST client, backoff, WebSocket client (buffering, reconnect, close codes, probe) | vitest with mocks | unit |
| Meet chat parsing and typing | vitest + jsdom against a copy of the backend's Meet mock page | unit |
| Whole extension flow | `tests/e2e/run.mjs`: built test extension + fake backend in real Chromium. Each extension context runs as a page with a fake `chrome.*` runtime because the available Chromium is chrome-headless-shell, which cannot load extensions. Covers: call detection on the Meet mock page, consent gating, session POST body, AudioWorklet frames over a real WebSocket (synthetic tone in place of tab capture), chat forwarding, suggestion approval, `send_chat` typing + `chat_sent`, ask, `speak`, reconnect after a dropped connection, stop + summary, tab close, rejected token, backend down, speak-into-call registration | real code, simulated extension runtime |
| Manifest and bundles | `tests/e2e/smoke.mjs` static checks; real unpacked load runs when `CHROMIUM` points to a full Chromium | static here; real load skipped in this sandbox |
| `chrome.tabCapture`, offscreen document as a real extension context, microphone grant, MAIN-world hook on real Meet, real meet.google.com DOM | manual | **not verified automatically** |

The integration harness launches Chromium with `--autoplay-policy=no-user-gesture-required`. Whether a real
offscreen document may start its AudioContext without that flag (it is created right after the user's Start
click) is part of the manual checklist below.

### Manual test checklist (real Chrome + real Meet)

1. Load `dist/` unpacked, set the backend URL/token, Test connection.
2. Join a test meeting with a second account or device. Badge shows `MEET`; popup shows "In call".
3. Tick consent, Start. Check: badge `REC`, in-page indicator, you still hear the other side, transcript
   segments arrive in the side panel.
4. From the other account, post a question in the chat. It appears as a chat segment; with Suggest a card
   appears; Post in chat types the answer into the chat from your account.
5. Turn off Wi-Fi for a few seconds: the side panel shows reconnecting, then resumes.
6. Stop: summary appears with a working dashboard link. Close the tab during a second session: it stops.
7. Optional: Include my microphone (grant once), Speak into the call (enable, reload Meet, join, approve with
   Speak, confirm the other account hears it).

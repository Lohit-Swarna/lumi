# One test call on each platform (Google Meet, Microsoft Teams, Zoom)

Lumi's joining has so far only run against the imitation rooms in `services/api/app/meetings/mock/`. One real
call on each platform shows what breaks. This page is the short version of [live-calls.md](live-calls.md):
about 15 minutes per platform, one laptop, one helper. Do the three calls on the same day with the same build.

## Before the first call

1. Install the release build and let the first setup finish (the orb says it is ready).
2. Ask one helper to join each call from their own phone or computer, signed in as themselves. They talk, type
   in the chat and share a slide. You host.
3. Keep Lumi's settings as they are. You send Lumi in by hand: **Join a meeting** in the Lumi app, paste the
   link.
4. Have a note open with one row per step below (pass or fail, and what you saw). Write down the clock time
   when something goes wrong.

## Host settings per platform

| Platform | How to host | Check before you start |
|---|---|---|
| Google Meet | meet.google.com > New meeting > Start an instant meeting. Copy the link. | People outside your account can ask to join. A personal Gmail allows this. A work account may need Host controls > Meeting access set to Open or Trusted. |
| Microsoft Teams | Teams (free or work) > Meet > Create a meeting link. Copy the link. | Keep the lobby on. Since mid-2026 Teams spots meeting assistants in the lobby and asks the organizer to approve them. Note exactly what the lobby shows next to Lumi. |
| Zoom | zoom.us > Host a meeting, or the Zoom app > New meeting. Copy the invite link with the passcode in it. | Turn on the Waiting Room. In the Zoom web settings, "Show a 'Join from your browser' link" must be on, because Lumi joins through the browser. |

## The call (same steps on every platform)

| # | Do | Pass |
|---|---|---|
| 1 | In Lumi: **Join a meeting**, paste the link. Note the time. | Within about a minute the host sees a request from a participant named **Lumi**. |
| 2 | Admit Lumi. | Lumi appears with the violet orb as its picture and posts its notice in the chat. |
| 3 | Talk for 3 minutes: you and the helper take turns. | Lumi's live transcript shows each person's **name** next to their words. |
| 4 | Type in the call chat: `@Lumi what's the capital of Portugal?` | An answer appears in the chat within a few seconds. |
| 5 | The helper says out loud: "Lumi, what have we talked about so far?" | Lumi answers from the call. |
| 6 | The helper shares a slide. You say: "Lumi, what's on the screen?" | 2 to 4 sentences that match the slide. |
| 7 | The helper says: "Lumi, stop listening." | Within about 2 seconds Lumi says it stopped and leaves. |
| 8 | Lumi app > Settings > Advanced > **Save a call report**. | A file named `lumi-call-report-<date>-<time>.json` is saved and its folder opens. |

If Lumi can't get in, don't try again straight away. Save the call report first (step 8), then write down what the
host saw: a request in the lobby or none, a "bot" or "unverified" label, an error.

## What the call report holds

It says which screen Lumi was on, which buttons and boxes it found (and which selector found them), which it looked
for and never saw, which messages the meeting page showed (lobby, denied, robot check, error page), the browser
version, and counts from the call: chat messages, how many different speakers, audio received. When a join fails or
the in-call controls are missing, it adds an outline of the page's controls in which every label is cut down to
common UI words.

It has no audio, transcript, chat text, names, e-mail addresses, meeting links or codes, and no screenshots. Lumi
keeps it in memory until you press **Save a call report** and never sends it anywhere. The file is plain JSON, so you
can read it before you send it.

## What to send back after each call

1. The call report file from step 8.
2. Your notes: platform, how you hosted (personal or work account, browser or app), the time, and pass or fail with
   one line for each of steps 1 to 7.
3. If a step failed: the log file (Settings > Advanced > **Open logs**). The last lines that start with
   `call report` sum up each call in one line.
4. If the host's screen showed something unexpected (a bot warning, an error), a screenshot of just that part.

## For developers: reading a report

- `outcome`: `joined`, `declined`, `failed:prejoin_not_found` (no join screen), `failed:join_button_not_found`,
  `failed:verification` (a robot check), `failed:site_error`, `failed:admission_timeout` and so on.
- `timeline`: the join steps with seconds since launch (`open_page`, `join_screen`, `name_entered`, `join_clicked`,
  `waiting`, `admitted`, `in_call`, `rejoin`, `end`) and every `page_says` cue.
- `elements_found`: for each key of `selectors/<platform>.json`, the index of the selector that matched first. A
  match far down the list means the preferred selectors are stale. `elements_never_found` lists keys Lumi looked for
  and never saw (some, like `camera_off_button`, are normal to miss).
- `self_check`: the chat, leave, participants and speaker groups checked after joining, with the key and selector that
  matched, or `null`.
- `page_outline`: the redacted controls of the page at the first failure. Compare its `label`, `test_id`, `id` and
  `class` values with the selector file to write the fix, then bump the file's `version` and `checked` date.

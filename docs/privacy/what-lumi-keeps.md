# What Lumi keeps

Lumi is a meeting assistant that runs on your own computer. This page says, in plain words, what it
keeps, what it never keeps and how the people in your call stay in control. Every promise here is
checked by an automated test in `services/api/tests`; the test names are listed so anyone can read them.

## Lumi asks before it joins

- When Lumi notices a meeting, it asks you first ("Hey, can I join in?"). Joining by itself is a
  setting you have to turn on. Checked by `test_defaults_ask_first`.
- With people from outside your team in the call, Lumi only takes notes and keeps its answers to your
  own apps, unless you change that. Checked by `test_defaults_ask_first`.
- It searches the web, shares a recap in the call or starts a doc only after your OK.

## Lumi says it is an AI, to everyone

- When it joins, Lumi posts in the meeting chat that it is an AI assistant taking notes for you, that
  no audio is saved, and how anyone can stop it. Its camera shows its own orb, not a person.
  Checked by `test_join_notice_names_the_owner_and_how_to_stop`.
- In a Hindi or Hinglish meeting the same notice follows in Hindi. Checked by
  `test_hindi_meeting_notice_wake_and_stop`.
- Someone who joins late never sees earlier chat messages, so Lumi tells people who joins late too,
  in one short message for everyone who arrived at about the same time.
  Checked by `test_late_joiners_get_a_notice`.

## Anyone in the call can stop it

- Anyone, not only you, can say "Lumi, stop listening" or type `/stop`. Lumi stops at once, throws away
  audio it has not transcribed yet, says so and leaves. Checked by `test_stop_listening_from_anyone`.
- In Hindi it understands "Lumi, सुनना बंद करो", "sunna band karo", "recording band kar do" and
  "ab mat suno". Checked by `test_hindi_stop`.

## What Lumi keeps, on your computer

| Kept | Why |
|---|---|
| The transcript, as text, with who said each line | Notes, answers and search across meetings |
| Notes, action items, decisions, docs and whiteboards | The meeting page |
| Questions people asked Lumi and its answers, with the web pages it used | The meeting page |
| Names shown in the call's participant list | Speaker names and "earlier meetings with these people" |
| Searchable pieces of the transcript (numbers computed from the text) | "Ask your meetings" |

All of it stays in Lumi's folder on your computer. Nothing is sent to an AI company: the speech
recognition and the language model run on your computer.

## What Lumi never keeps

- **No audio.** Sound goes from the call to speech recognition in memory and is dropped. Lumi never
  writes a sound file. Checked by `test_nothing_saves_audio` and `test_no_code_writes_audio_files`.
- **No voiceprint.** Lumi knows who is talking from the meeting app's own "speaking" indicator, or
  calls people "You" and "Others" when it listens on your computer. It never measures anyone's voice.
  Checked by `test_no_voiceprint_code`.
- **No video and no screenshots.** When someone asks "Lumi, what's on the screen?", the picture is
  described and then dropped.

## What leaves your computer

- Web searches, only after your OK: the search words go to a search engine, and Lumi reads the pages
  it finds. The transcript is not sent.
- A recap email, only when you send it, from your own mail.
- Nothing else. There are no analytics and no tracking.

## Deleting

- Delete one meeting from its page, or everything with "Delete all my data" in Lumi's account
  settings.
- The privacy setting "keep meetings for N days" deletes older meetings automatically.

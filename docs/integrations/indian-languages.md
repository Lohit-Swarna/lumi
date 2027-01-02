# Hindi, Hinglish and Indian English

Lumi understands meetings in Hindi, in Hinglish (Hindi mixed with English) and in Indian English,
entirely on your computer. This page says how, and how to measure it.

## Choosing the language

Settings > Language & translation > Spoken language (`language.spoken_language`, or `language` when a
meeting is started through the API):

| Setting | Use it for | What speech recognition does |
|---|---|---|
| Auto-detect (`""`) | Meetings in one language | Whisper picks a language for each sentence, any of about 100 |
| English (India) (`en-in`) | Indian-accented English | Always English. Whisper sometimes takes Indian English for Hindi, Urdu or Welsh; this prevents it |
| Hindi + English (Hinglish) (`hi-en`) | Meetings that mix Hindi and English | Each sentence is Hindi or English, nothing else. Hindi is written in Devanagari, never in Urdu script |
| Hindi (`hi`) | Meetings only in Hindi | Always Hindi |

Other Indian languages mixed with English work the same way through the API (`ta-en`, `te-en`, `bn-en`,
`mr-en`, `kn-en`, `ml-en`, `gu-en`, `pa-en`); the settings list offers Hindi + English only for now.

How `hi-en` works (`app/speech/stt.py`, `app/speech/languages.py`): faster-whisper detects the language of
the sentence. If it is Hindi or English, that result is kept. If Whisper picked anything else, most often
Urdu for Hindi speech, the sentence is decoded again in the likelier of Hindi and English, counting
Urdu's probability as Hindi's (they are one spoken language). Decoding is lazy, so the first decode costs
nothing extra; only the sentences that needed it are decoded twice.

## In the call

- **The wake word in Devanagari.** Speech recognition writes "Lumi" as "लूमी" or "लुमी" in Hindi. The
  address detector reads Devanagari through a rough Latin spelling, so "लूमी, कल की मीटिंग कब है?",
  "Arey Lumi, budget kitna hai?" and "Suno Lumi, deadline batao" all reach Lumi, while "Lumi ne kaha
  tha..." and "लूमी का जवाब सही था" (talking about Lumi) don't.
- **Stopping in Hindi.** "Lumi, सुनना बंद करो", "sunna band karo", "recording band kar do",
  "notes lena band karo" and "ab mat suno" stop Lumi at once, like "Lumi, stop listening".
- **Replies in the asker's language and script.** A question in Devanagari gets a Hindi answer in
  Devanagari; a question in Hinglish written in Latin letters ("Neha design kab tak share karegi?") gets a
  Hinglish answer in Latin letters; an English question gets English, even in a Hindi meeting.
- **The join notice in Hindi.** In a Hindi or Hindi + English meeting Lumi's notice in the chat is
  followed by the same notice in Hindi, worded without grammatical gender. People who join late get a
  short notice too, in both languages.

## After the call

Notes, minutes, action items, docs and whiteboards of a Hindi + English or Indian English meeting are
written in English (with names in Latin letters), unless Settings > Summary language says otherwise. A
meeting set to Hindi alone keeps Hindi notes, as before. The prompts tell the model that the transcript
may mix Hindi and English in either script, and to keep names, numbers and dates exactly as said.

## Measuring it

`tests/e2e-real/quality.py` grades all of this with the real models (see `docs/testing/quality.md`):

- answers to Hinglish, Hindi and Indian-English questions (facts, nothing invented, right script);
- notes of a Hinglish and a Hindi meeting (decisions, action items with owners, English notes);
- speech recognition on FLEURS Hindi and on your own recordings of the 24 sentences in
  `tests/e2e-real/quality_cases/read-aloud.tsv`, with "auto" and "hi-en" side by side, so the report shows
  how often Hindi came out in Urdu script and what the mode changes.

## Not done yet

- A larger speech model for Hindi. Measured on FLEURS Hindi (`docs/testing/quality.md`): Whisper base
  is unusable for Hindi (over 100% word errors), small makes 59% word errors in Lumi's Hindi setting and
  large-v3-turbo 32%, at about the same speed. The next step is to offer large-v3-turbo (1.6 GB) when the
  spoken language is Hindi or Hindi + English, and never to use base for Hindi.
- AI4Bharat's IndicConformer (MIT, 22 Indian languages) as a second engine, if the numbers show Whisper
  falls short.
- Spoken answers in Hindi need a Hindi voice (Piper has `hi_IN` voices); Lumi answers in writing by default.

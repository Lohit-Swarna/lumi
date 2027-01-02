# Quality check with the real models

`tests/e2e-real/quality.py` grades what people actually get from Lumi: its answers in the call, its
notes and action items, and its speech recognition, with the same local models the desktop app uses.
The grading itself is tested (`services/api/tests/test_quality_harness.py`); the numbers need a
computer that can download the models.

## Run it

From the repository root, after `make setup`:

```
# the language model llama-server, like the desktop app does
apps/desktop/scripts/fetch-llama-server.sh

# answers and notes with the light profile (Qwen3-VL 2B), plus Hindi speech
.venv/bin/python tests/e2e-real/quality.py --download light --speech fleurs-hi

# the standard profile (Qwen3-VL 4B), two speech models, and your own recordings
.venv/bin/python tests/e2e-real/quality.py --download standard --whisper small,large-v3-turbo \
    --speech fleurs-hi,own:~/lumi-clips
```

With a model server you already run (llama-server, or Ollama's OpenAI-compatible `/v1`):

```
.venv/bin/python tests/e2e-real/quality.py --llm-url http://127.0.0.1:11434/v1 --llm-model qwen3-vl:4b-instruct
```

It prints a summary and writes `report.md` and `report.json` in a temporary folder (or `--work DIR`).

## Your own recordings

Read the 24 sentences in `tests/e2e-real/quality_cases/read-aloud.tsv` aloud: 8 in Indian English, 8 in
Hinglish and 8 in Hindi. Save each one with its id as the file name, for example `en-01.m4a`, `hg-01.m4a`,
`hi-01.m4a` (a phone's voice recorder is fine: wav, m4a, mp3, ogg and webm all work), all in one folder,
and pass `--speech own:FOLDER`. Recordings from a few different people, in a quiet room and in a call,
give the most honest picture.

## What it grades

| Part | Cases | Passes when |
|---|---|---|
| Answers | 20 questions in 4 meetings (Indian English, Hinglish, Hindi, English) and 5 general ones | The facts are there, nothing the meeting didn't say is invented, the reply uses the asker's script (Hinglish -> Latin-letter Hinglish, Hindi -> Devanagari), 4 sentences at most |
| Notes | Minutes and live action items of the 4 meetings | Decisions and action items found, with the right owner; nothing invented; English notes for the Hinglish and Hindi meetings |
| Speech | FLEURS Hindi test clips, your recordings | Word and character error rates; "romanized" error rate (fair when Hinglish comes out in Devanagari); how often Hindi came out in Urdu script; speed |

Each speech clip is transcribed in each `--speech-modes` setting: `auto` (Whisper's own detection) and
`clip` (the clip's own setting: `en-in`, `hi-en` or `hi`), so the report shows what Lumi's language
modes change.

No web search runs: answers measure the local model alone. The exit code is 0 when the answer pass rate
(`--min-answers`, default 70%), the notes score (`--min-notes`, 70%) and the word error rate in Lumi's own
mode (`--max-wer`, 35%) are met.

## On GitHub

`.github/workflows/quality.yml` runs the same check on GitHub's servers, which can download the models:
add the label `quality-check` to a pull request (everything, one to two hours) or `quality-check-quick`
(answers and notes only, about 15 minutes), or start it from the Actions tab. The report is in the run's
summary and in the `quality-light` and `quality-standard` artifacts.

## Results, 2 January 2027 (GitHub's 4-core Linux servers, no GPU)

| | Light (Qwen3-VL 2B) | Standard (Qwen3-VL 4B) |
|---|---|---|
| Answers passed | 19/20 | 20/20 |
| Time per answer, median / 95th percentile | 3.6 s / 10.3 s | 3.2 s / 12.7 s |
| Notes score (decisions, action items, owners) | 89% | 100% |
| Notes that invented something | 0 of 4 | 0 of 4 |

Hindi speech (FLEURS Hindi, 40 clips, beam 1), "auto" = Whisper's own detection, "Hindi" = Lumi's setting:

| Speech model | Word errors, auto -> Hindi | Character errors, auto -> Hindi | Urdu script, auto -> Hindi | Seconds per second of audio |
|---|---|---|---|---|
| base | 105% -> 105% | 106% -> 109% | 32% -> 28% | 0.4 |
| small | 66% -> 59% | 40% -> 27% | 12% -> 0% | 1.2 |
| large-v3-turbo | 52% -> 32% | 39% -> 13% | 25% -> 0% | 1.2 |

One run each; answers vary a little between runs (the light model scored 16 to 19 of 20).

`tests/e2e-real/harness.py` is the other real-model check: it runs a whole call end to end (the bot in the
imitation Meet room, the stream protocol, the recap, the screen and "stop listening") and times it.

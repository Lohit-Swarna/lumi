# Architecture

```
                 ┌──────────────────────────── app container ─────────────────────────────┐
 Google Meet /   │  Chromium (Playwright)                                                  │
 Teams call  ◄──►│   inject.js: synthetic mic + avatar camera, RTCPeerConnection audio tap │
                 │        │ 16 kHz PCM (exposed binding)      ▲ WAV (page.evaluate)        │
                 │        ▼                                    │                            │
                 │  Segmenter (VAD) ──► faster-whisper ──► transcript ──► AddressDetector  │
                 │                                              │              │ "Hey Nova" │
                 │                                              ▼              ▼            │
                 │                     SQLite ◄── MeetingSession ──► MeetingAgent           │
                 │                       │            │  chat/voice    │  route ─► search? │
                 │  FastAPI + WebSocket ◄┘            │                ├─► SearXNG (JSON)   │
                 │   + React dashboard                │                ├─► PageReader       │
                 │                                    ▼                └─► Ollama (LLM)     │
                 │                               Piper TTS                                   │
                 └──────────────────────────────────────────────────────────────────────────┘
                          │                                   │                  │
                     :8000 (you)                       searxng:8080        ollama:11434
```

## Flow of one question

1. A participant says *"Hey Nova, what's the latest Python release?"*.
2. The meeting page delivers remote audio to the injected script through WebRTC; the script mixes all
   remote tracks, downsamples to 16 kHz and streams 256 ms PCM chunks to Python.
3. `Segmenter` (energy VAD with an adaptive noise floor and pre-roll) cuts utterances;
   `faster-whisper` transcribes each one (with the bot's name as a hotword).
4. `AddressDetector` notices the wake phrase (tolerant of misheard names, and of the name at the end of a
   question). A bare "Hey Nova" opens an 8-second window for the question that follows; after an
   answer, a follow-up question in the next 8 seconds needs no wake word.
5. `MeetingAgent.route` asks the LLM (JSON mode) whether to search, answer directly, summarise or
   translate, with heuristics as fallback. For search it queries SearXNG, reads the top pages in
   parallel (`PageReader`, with SSRF protection), and asks the LLM to answer with `[n]` citations.
6. The session posts the answer with numbered source links in the meeting chat (links are clickable
   there), speaks a citation-free version through Piper into the synthetic microphone, stores the Q&A,
   and streams everything to the dashboard over WebSocket.

## Memory

`MeetingMemory` keeps the full transcript, recent Q&A and rolling notes. Every
`MA_SUMMARY_REFRESH_SEGMENTS` lines the agent folds the transcript into the notes, so the prompt stays
small in long meetings while older context is kept. After the meeting the final minutes are produced
with a map-reduce pass over the whole transcript. Questions about a finished meeting are answered from
the stored transcript.

## Concurrency

Each meeting runs as an asyncio task with its own browser. Speech recognition and LLM calls go through
process-wide semaphores so several meetings share the CPU/GPU fairly. `MA_MAX_CONCURRENT_BOTS` caps
the number of browsers.

## Test meetings

`/mock/meet/<room>` and `/mock/teams/<room>` serve local pages that reproduce the parts of the
Meet/Teams UI the drivers rely on, with a WebRTC loopback "participant". The real drivers join them,
so the end-to-end tests exercise the same code paths a real call does, and the dashboard's
"Test room" lets you try the whole pipeline without a meeting.

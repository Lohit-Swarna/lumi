# Voice model license inventory

Piper voices are downloaded at first start by `infrastructure/docker/download-models.sh`, which also saves
each voice's `MODEL_CARD`. Read it before redistributing a voice.

| Voice | Dataset | Dataset license | Default | Notes |
|---|---|---|---|---|
| `en_US-ljspeech-medium` | LJ Speech | Public domain | **Yes** | Many Piper voices are fine-tuned from a base checkpoint trained on another dataset; the MODEL_CARD states the lineage |
| `en_US-libritts_r-medium` | LibriTTS-R | CC-BY-4.0 | No | Attribution required |
| `en_US-lessac-*` | Blizzard 2013 Lessac | Blizzard Challenge terms (research-oriented) | No | **Check before commercial use** |
| espeak-ng voices (`MA_TTS_BACKEND=espeak`) | rule-based | GPL-3.0 (program) | No | Robotic fallback; runs as a separate program |

No voice files are committed to the repository or included in the images.

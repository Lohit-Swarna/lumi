# Third-party components and model licenses

OpenMeet Assistant's own code is licensed under **Apache-2.0** (see `LICENSE`). It talks to the
components below as separate programs or network services, or imports them as libraries.
This file records each license and anything that needs care when you redistribute.
It is a summary to help you, not legal advice; check each upstream license for your use case.

## Default models

| Model | Used for | License | Notes |
|---|---|---|---|
| **Qwen3 4B** (`qwen3:4b` via Ollama) | answers, routing, translation, summaries | **Apache-2.0** | Default. All Qwen3 sizes (0.6B to 235B) are Apache-2.0. |
| **Whisper** weights (`small` by default), CTranslate2 conversions by Systran | speech recognition | **MIT** | Downloaded by faster-whisper from Hugging Face on first use. |
| **Piper voice `en_US-ljspeech-medium`** | the assistant's voice | Dataset: LJ Speech, **public domain**; voice released in `rhasspy/piper-voices` | Many Piper voices are fine-tuned from a base checkpoint trained on other datasets. Read the `MODEL_CARD` file downloaded next to the voice, and check it before commercial use. |

### Alternative models (license checked)

| Model | License | OK to redistribute? |
|---|---|---|
| Qwen3 (any size), Qwen2.5 0.5B/1.5B/7B/14B/32B | Apache-2.0 | Yes |
| Qwen2.5 **3B** and **72B** | Qwen Research / Qwen license | **Restricted**, avoid for open distribution |
| Mistral 7B, Mistral Nemo, Mistral Small 3.x | Apache-2.0 | Yes |
| Phi-3 / Phi-4 / Phi-4-mini | MIT | Yes |
| OLMo 2 (AI2) | Apache-2.0 | Yes |
| Granite 3.x (IBM) | Apache-2.0 | Yes |
| Llama 3.x | Llama Community License | **Restricted** (acceptable-use policy, 700M MAU clause, naming) |
| Gemma 2/3 | Gemma Terms of Use | **Restricted** (use restrictions flow down) |
| NLLB-200 (translation) | CC-BY-NC-4.0 | **Non-commercial**; not used. Translation is done by the LLM instead. |
| Piper voices based on `lessac` | Blizzard 2013 dataset terms | **Check the model card**; the default voice is ljspeech instead |

## Services (run as separate containers)

| Component | License | How it is used |
|---|---|---|
| [Ollama](https://github.com/ollama/ollama) | MIT | HTTP API at `MA_OLLAMA_URL` |
| [SearXNG](https://github.com/searxng/searxng) | **AGPL-3.0** | Separate container, queried over its JSON API. No SearXNG code is included in this project. If you modify SearXNG and expose it to users over a network, AGPL requires you to offer them its source. |

## Programs bundled in the Docker image

| Component | License | Notes |
|---|---|---|
| [Piper](https://github.com/rhasspy/piper) 2023.11.14-2 release binary | MIT | Run as a subprocess. |
| espeak-ng (inside the Piper release, and optional `espeak` TTS backend) | **GPL-3.0** | Run as a separate program, never linked into this code. When you distribute the Docker image you distribute espeak-ng: the GPL then requires offering its source (https://github.com/espeak-ng/espeak-ng). |
| Chromium (Debian package, or Playwright's build) | BSD-3-Clause and others | Debian's package carries its own copyright file at `/usr/share/doc/chromium/copyright`. |
| ONNX Runtime (inside Piper) | MIT | |
| FFmpeg (Debian package) | LGPL-2.1+ / GPL (Debian build) | Used only as a command-line tool to convert uploaded audio. |
| Xvfb | MIT/X11 | Virtual display for the headed browser. |

## Python libraries

| Library | License |
|---|---|
| FastAPI, Starlette | MIT, BSD-3-Clause |
| Uvicorn | BSD-3-Clause |
| Pydantic, pydantic-settings | MIT |
| HTTPX | BSD-3-Clause |
| SQLAlchemy | MIT |
| Beautiful Soup 4 | MIT |
| lxml | BSD-3-Clause |
| NumPy | BSD-3-Clause |
| Playwright for Python | Apache-2.0 |
| faster-whisper | MIT |
| CTranslate2 | MIT |
| python-multipart | Apache-2.0 |
| pytest, pytest-asyncio (dev) | MIT, Apache-2.0 |

## JavaScript libraries (dashboard)

| Library | License |
|---|---|
| React, React DOM | MIT |
| React Router | MIT |
| lucide-react (icons) | ISC |
| Tailwind CSS | MIT |
| Vite, @vitejs/plugin-react | MIT |
| TypeScript | Apache-2.0 |

## Summary

Every default component allows open-source redistribution. Two things need attention when you
ship the Docker image or a fork: the **GPL-3.0 espeak-ng** binary inside Piper (offer its source),
and **SearXNG's AGPL-3.0** if you modify it and serve it to others. Swapping in a Llama or Gemma
model, a lessac-based Piper voice, or NLLB brings their extra restrictions with it.

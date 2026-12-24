# Model license inventory

No model weights are committed to this repository or baked into the installers or images. The desktop app
downloads them on first launch (`services/api/app/setup/models.json`; resumable, size- and hash-checked,
mirror override `MA_MODEL_MIRROR`); servers pull them through Ollama.

## Desktop app (first-run download)
| Component (UI name) | Standard profile | Light profile (< 12 GB RAM) | License |
|---|---|---|---|
| Language model (v4: vision-language, also describes a shared screen) | `Qwen/Qwen3-VL-4B-Instruct-GGUF`: `Qwen3VL-4B-Instruct-Q4_K_M.gguf` (~2.5 GB) + vision projector `mmproj-Qwen3VL-4B-Instruct-F16.gguf` (~836 MB) | `Qwen/Qwen3-VL-2B-Instruct-GGUF`: `Qwen3VL-2B-Instruct-Q8_0.gguf` (~1.83 GB) + `mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf` (~445 MB) | Apache-2.0 |
| Language model (v2/v3, kept as `legacy` variants) | `Qwen/Qwen3-4B-GGUF` Q4_K_M (~2.5 GB) | `Qwen/Qwen3-1.7B-GGUF` Q8_0 (~1.8 GB) | Apache-2.0 |
| Search memory (embeddings) | `nomic-ai/nomic-embed-text-v1.5-GGUF` Q8_0 (~146 MB) | same | Apache-2.0 |
| Speech recognition | `Systran/faster-whisper-small` (~487 MB) | `Systran/faster-whisper-base` (~148 MB) | MIT |
| Voice | `rhasspy/piper-voices` en_US-ljspeech-medium (~63 MB) | same | see VOICES.md |
| Voice detection | Silero VAD (bundled) | same | MIT |

Sizes are approximate and hashes are recorded on first download (trust on first use) because the build
environment could not reach Hugging Face; pin them in `models.json` before a public release.

**v4 vision models.** Both repositories are Qwen's official GGUF releases and are tagged `apache-2.0`
(file lists and licences checked 2026-12-24 on
[Qwen/Qwen3-VL-4B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/tree/main) and
[Qwen/Qwen3-VL-2B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/tree/main); each also
publishes F16/Q8_0/Q4_K_M weights and F16/Q8_0 projectors). The projector (`role: "mmproj"` in `models.json`)
belongs to its model variant and is passed to `llama-server --mmproj`; without it Lumi still works but says
plainly that it can't look at the screen. Machines that already downloaded the v3 text-only model keep using
it (setup status shows the language model `ready` with an `upgrade` offer) until the vision model is
downloaded. Light profile: below 12 GB of RAM (`auto_profile`). The 2B projector is Q8_0 to keep the light
download small; the standard profile uses the F16 projector.

## Server (Docker) defaults Verify the license of any model you add before redistributing it.

| Role | Default | Source | License | Redistributable | Notes |
|---|---|---|---|---|---|
| Language model | `qwen3-vl:4b-instruct` (`qwen3-vl:2b-instruct` below 12 GB RAM) | Ollama library (Alibaba Qwen) | Apache-2.0 | Yes | v4: vision-language (screen descriptions). The bare `qwen3-vl:4b` tag is a different build (digest `a1b29c246319` vs `84f7ed8042fa` for `4b-instruct`) that lists the thinking capability, so the defaults name the instruct tags ([ollama.com/library/qwen3-vl](https://ollama.com/library/qwen3-vl)). `qwen3:4b` and other text models still work; Lumi then says it can't see the screen. |
| Embeddings | `nomic-embed-text` (v1.5) | Ollama library (Nomic AI) | Apache-2.0 | Yes | Semantic meeting memory |
| Speech recognition | Whisper `small` (CTranslate2 conversion) | `Systran/faster-whisper-*` on Hugging Face | MIT | Yes | Downloaded by faster-whisper |
| Voice activity detection | Silero VAD v6 (ONNX) | bundled inside the faster-whisper wheel | MIT | Yes | Runs fully offline |
| Speech synthesis | Piper `en_US-ljspeech-medium` | `rhasspy/piper-voices` | Voice released by rhasspy; dataset LJ Speech is public domain | Yes, check the MODEL_CARD | See VOICES.md |

## Alternatives checked
| Model | License | Use for open distribution? |
|---|---|---|
| Qwen3 any size; Qwen2.5 0.5B/1.5B/7B/14B/32B | Apache-2.0 | Yes |
| Qwen2.5 **3B**, **72B** | Qwen Research / Qwen License | **No** (restricted) |
| Mistral 7B, Mistral Nemo, Mistral Small 3.x | Apache-2.0 | Yes |
| Phi-3 / Phi-4 / Phi-4-mini | MIT | Yes |
| OLMo 2, Granite 3.x | Apache-2.0 | Yes |
| Llama 3.x | Llama Community License | **Restricted** (AUP, 700M MAU clause, naming) |
| Gemma 2/3 | Gemma Terms of Use | **Restricted** |
| mxbai-embed-large, bge-m3 | Apache-2.0 / MIT | Yes |
| NLLB-200 (translation) | CC-BY-NC-4.0 | **No** (non-commercial); translation uses the LLM instead |

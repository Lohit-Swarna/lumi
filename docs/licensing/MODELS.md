# Model license inventory

No model weights are committed to this repository or baked into the Docker images; they are downloaded on
first use from their publishers. Verify the license of any model you add before redistributing it.

| Role | Default | Source | License | Redistributable | Notes |
|---|---|---|---|---|---|
| Language model | `qwen3:4b` | Ollama library (Alibaba Qwen) | Apache-2.0 | Yes | All Qwen3 sizes are Apache-2.0 |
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

# Third-party components and licenses

Models: see MODELS.md. Voices: see VOICES.md. Machine-readable SBOMs: `sbom/`.

Lumi's own code is licensed under **Apache-2.0** (see `LICENSE`). It talks to the
components below as separate programs or network services, or imports them as libraries.
This file records each license and anything that needs care when you redistribute.
It is a summary to help you, not legal advice; check each upstream license for your use case.

## Default models

| Model | Used for | License | Notes |
|---|---|---|---|
| **Qwen3-VL 4B Instruct** (standard) / **Qwen3-VL 2B Instruct** (light), GGUF + vision projector | answers, routing, translation, summaries, docs, screen descriptions | **Apache-2.0** | Default since v4 (see MODELS.md). Ollama tags `qwen3-vl:4b-instruct` / `qwen3-vl:2b-instruct`. |
| Qwen3 4B / 1.7B (text only) | legacy profiles from v2/v3 | **Apache-2.0** | Kept so existing installs keep working; the app offers the upgrade. |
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

## Notes from the SBOM scan (docs/licensing/sbom)

- No GPL/AGPL package appears in any npm SBOM or in the Python package metadata.
- `flatbuffers` (via onnxruntime) declares no license in its metadata; upstream is Apache-2.0.
- `certifi` and `tqdm` are MPL-2.0 (file-level copyleft; used unmodified).
- **PyAV (`av`, pulled in by faster-whisper)** is BSD-3-Clause, but its PyPI wheels bundle FFmpeg
  libraries that include GPL components (e.g. libx264). The API Docker image therefore contains GPL
  code, like espeak-ng: when you redistribute the image, offer the corresponding FFmpeg source. The
  desktop sidecar replaces PyAV with a stub by default to avoid this.

## Additional services (Lumi stack)

| Component | License | How it is used |
|---|---|---|
| PostgreSQL 16 (`pgvector/pgvector` image) | PostgreSQL License | Database (separate container) |
| pgvector | PostgreSQL License | Vector search for meeting memory |
| Valkey 8 | BSD-3-Clause | Redis-protocol search cache (separate container). Redis 7.4+ is not OSI-licensed, so Valkey is the default |
| Caddy 2 | Apache-2.0 | Static website server and HTTPS reverse proxy |

## Bundled in the Lumi desktop app (v2)

| Component | License | Notes |
|---|---|---|
| llama.cpp `llama-server` (release b13000) | MIT | Local language-model engine, run as a separate program; its LICENSE ships next to it |
| Piper release binary (Linux, Windows) | MIT | Bundles **espeak-ng (GPL-3.0-or-later)** and onnxruntime (MIT) as separate libraries/programs; offer espeak-ng source when distributing installers. Not bundled on macOS yet |
| Lumi engine sidecar (PyInstaller one-file of `services/api`) | Apache-2.0 + its dependencies | PyAV replaced by a stub by default (see below) |
| Rust: sysinfo, tokio-tungstenite, chrono, base64, x11rb, libloading, notify-rust, tauri-plugin-notification (+ windows-*, objc2-*, zbus) | MIT / Apache-2.0 / ISC / Zlib | 531 crates checked, no GPL |
| Fonts: Inter, JetBrains Mono | SIL OFL 1.1 | Permits bundling in software |

The app downloads its models on first launch (MODELS.md, VOICES.md); none are inside the installers.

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
| Alembic (+ Mako, MarkupSafe) | MIT, MIT, BSD-3-Clause |
| pg8000 (+ scramp, asn1crypto) | BSD-3-Clause, MIT-0, MIT | Chosen over psycopg (LGPL-3.0) |
| redis-py | MIT |
| icalendar (+ tzdata) | BSD-2-Clause (+ Apache-2.0) |
| python-dateutil | Apache-2.0 / BSD-3-Clause |
| cryptography (+ cffi, pycparser) | Apache-2.0 / BSD-3-Clause (+ MIT, BSD-3-Clause) | ChaCha20-Poly1305 for phone reading |
| segno | BSD-3-Clause | QR codes for pairing a phone |
| gguf (tests only) | MIT |
| trafilatura (+ courlan, htmldate, dateparser, regex, tzlocal) | Apache-2.0, Apache-2.0, Apache-2.0, BSD-3-Clause, Apache-2.0 AND CNRI-Python, MIT |
| onnxruntime (Silero VAD) | MIT |
| certifi | MPL-2.0 (file-level copyleft; unmodified) |
| pytest, pytest-asyncio (dev) | MIT, Apache-2.0 |

## JavaScript libraries (website, dashboard, extension, desktop shell)

| Library | License |
|---|---|
| React, React DOM, scheduler | MIT |
| React Router | MIT |
| motion (Framer Motion) | MIT |
| Radix UI primitives (dialog, dropdown-menu, tabs, switch, select, tooltip, toast, accordion) | MIT |
| cmdk, clsx, tailwind-merge | MIT |
| lucide-react | ISC |
| @noble/ciphers | MIT | ChaCha20-Poly1305 on the phone page (dashboard) |
| @fontsource-variable/inter, @fontsource-variable/jetbrains-mono | SIL OFL 1.1 (fonts) |
| @tauri-apps/api, @tauri-apps/cli | Apache-2.0 OR MIT |
| Build/test only: Vite, Tailwind CSS, Vitest, jsdom, Testing Library, ws, fflate, playwright-core, TypeScript | MIT / Apache-2.0 |
| Build-only transitive: lightningcss (MPL-2.0), graceful-fs / lru-cache (BlueOak-1.0.0) | not shipped in builds |

## Desktop app (Rust, Tauri v2)

Tauri 2 and plugins (shell, single-instance, autostart, opener), serde, tokio, reqwest, cpal, which, url:
MIT / Apache-2.0. Across the 348-crate tree: MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0, and MPL-2.0
(cssparser, selectors, dtoa-short, option-ext, via Tauri). No GPL crates.

- **PyInstaller** (GPL-2.0-or-later with bootloader exception) builds the backend sidecar; the exception
  permits distributing the frozen app under Apache-2.0.
- **PyAV** wheels bundle FFmpeg with libx264 (GPL). The sidecar build replaces PyAV with a stub by default
  (faster-whisper only uses it to decode files); `--with-pyav` bundles the real one and makes the sidecar GPL.
- **AppImage** bundles LGPL WebKitGTK/GTK/libayatana-appindicator; the .deb/.rpm use system libraries.

### Added in v4
- Sign-in and keychain: `ring` (Apache-2.0 AND ISC), `keyring` 3 (MIT OR Apache-2.0) with secret-service/zbus
  (MIT), rustls + rustls-native-certs (Apache-2.0/ISC/MIT).
- Updates: `tauri-plugin-updater`, `tauri-plugin-process` (MIT/Apache-2.0), minisign-verify (MIT), zip (MIT).
- macOS system audio: objc2, objc2-screen-capture-kit, objc2-core-media and related (Zlib OR Apache-2.0 OR MIT).
- Windows native-messaging registration: `winreg` (MIT).
- `webpki-root-certs` (**CDLA-Permissive-2.0**) appears in `Cargo.lock` through the updater's dependency tree
  but is compiled only for wasm32; `cargo tree` shows it is not built for macOS, Windows or Linux.
- Full list: `sbom/desktop-rust-crates.csv` (624 crates; only MPL-2.0 via Tauri's CSS parser and the wasm-only
  CDLA crate fall outside MIT/Apache/BSD/ISC/Zlib/Unicode/CC0).
- No third-party SDKs for sign-in: Google, Microsoft and Claude are reached with standard OAuth/OpenID Connect
  over HTTPS. Using them is subject to each provider's developer terms (the Claude Console's Linked Identity
  Terms for "Sign in with Claude").

## Original dashboard list (kept for reference)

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

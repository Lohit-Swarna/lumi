# Security and privacy model

- **Local processing.** Speech recognition (faster-whisper), the language model (Ollama), embeddings,
  speech synthesis (Piper) and search (your SearXNG) run on hardware you control. No audio, transcript
  or answer is sent to a third-party AI service. There is no analytics or telemetry in any app.
- **Crash reports** (`docs/support/crash-reports.md`) are off until the person says yes after their first
  crash, hold no meeting content (versions, system type, error type and code locations only), stay on the
  computer, and are never sent by Lumi: the person reads each one and may post it as a GitHub issue
  themselves. Saying no deletes them and keeps none.
- **Web search** sends only search queries to the engines your SearXNG queries, and fetches the pages it
  reads; meeting audio and transcripts never leave the server.
- **Consent.** The extension refuses to capture until the user ticks "I have told participants this
  meeting is transcribed" (never pre-ticked); `privacy.require_consent` defaults to true. The bot
  greets the meeting as an AI assistant and shows it on its camera.
- **Recording indicators.** Extension: toolbar badge "REC" and an in-page pill with a Stop button.
  Dashboard: REC timer on live meetings. Bot: visible participant tile.
- **No hidden recording, no unauthorised access.** Capture starts only from a user action; the bot
  waits for admission and never bypasses waiting rooms or sign-in.
- **Authentication.** `MA_ADMIN_PASSWORD` enables dashboard sign-in (HMAC-signed 7-day session tokens,
  login rate limiting); `MA_API_TOKEN` protects the API for scripts and the extension. Both are
  constant-time compared. Set them before exposing any port.
- **Phone reading** (off by default; `docs/architecture/phone.md`). When it is on, a separate read-only
  listener on the local network serves a phone page; the main API stays on 127.0.0.1. Phones pair with a
  one-time QR code whose key never crosses the network, and every request and answer is sealed with
  ChaCha20-Poly1305 under that phone's own key. Only local-network addresses may connect, and a phone can
  be removed at any time. Meeting links, settings and diagnostics are never sent to a phone.
- **Transport.** Behind the Caddy profile everything is HTTPS with HSTS. The extension only talks to the
  backend URL you configure (non-local URLs need an explicit host permission grant).
- **Input validation.** Pydantic models with length limits on every body; WebSocket frames over 1 MB
  are rejected; the page reader refuses URLs resolving to private, loopback or link-local addresses
  (SSRF guard, also for every request a rendered page makes).
- **Secrets.** Read from environment/.env only; redacted in logs (including access logs); the session
  key is generated with owner-only permissions when not provided.
- **Retention and deletion.** `privacy.retention_days` deletes old meetings hourly; the dashboard deletes
  a meeting, its memory only, or all data (typed confirmation). PostgreSQL data lives in the `postgres`
  volume, so disk encryption of the host protects data at rest; database-level column encryption is not
  implemented.

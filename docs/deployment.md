# Deployment

## Quick start (any Linux/macOS/Windows host with Docker)
```bash
git clone https://github.com/lumi-ai/lumi-ai && cd lumi-ai
cp .env.example .env        # set MA_ADMIN_PASSWORD, MA_API_TOKEN, POSTGRES_PASSWORD, SEARXNG_SECRET
docker compose up -d
```
- Dashboard + API: http://localhost:8000 · Website: http://localhost:3000
- First start downloads Qwen3 4B (~2.5 GB) and nomic-embed-text (~270 MB) in the `ollama-pull` job
  (`docker compose logs -f ollama-pull`), a Piper voice (~60 MB) and Whisper `small` (~0.5 GB) on first use.
- GPU: `docker compose -f docker-compose.yml -f infrastructure/docker/gpu.yml up -d`.

| Service | Image | Purpose | Health check |
|---|---|---|---|
| app | `infrastructure/docker/api.Dockerfile` | API, meeting bots, dashboard | `/api/auth/status` |
| website | `infrastructure/docker/website.Dockerfile` | marketing site (Caddy static) | `GET /` |
| postgres | `pgvector/pgvector:pg16` | meetings, settings, semantic memory | `pg_isready` |
| valkey | `valkey/valkey:8-alpine` | search cache (Redis protocol) | `valkey-cli ping` |
| ollama + ollama-pull | `ollama/ollama` | LLM and embeddings | - |
| searxng | `searxng/searxng` | private metasearch | - |
| caddy (profile `proxy`) | `caddy:2-alpine` | HTTPS front door | - |

If your network can't reach Debian's package mirrors, build the API from
`infrastructure/docker/api-ubuntu.Dockerfile` instead (set `dockerfile:` in compose). Behind a
TLS-intercepting corporate proxy pass its CA with `--secret id=extra_ca,src=ca.pem`.

## Production (public server)
1. Point DNS for `MEETMIND_DOMAIN` (dashboard/API) and `WEBSITE_DOMAIN` at the host; set both in `.env`.
2. Set every secret in `.env`; keep `MA_PORT`/`WEBSITE_PORT` bound to localhost or firewalled.
3. `docker compose --profile proxy up -d` - Caddy obtains TLS certificates automatically.
4. Add the extension's backend URL as `https://$MEETMIND_DOMAIN` and paste `MA_API_TOKEN`.

## Team server

A team can run one Lumi engine for everyone instead of one per laptop: the participant ("Lumi")
then joins Meet, Teams and Zoom from the server, and the desktop apps and extensions talk to it.

1. Deploy the stack as in "Production" above (HTTPS through Caddy; the address must be reachable
   from people's computers, e.g. `https://lumi.yourcompany.com`).
2. Set `MA_API_TOKEN` in `.env` to a long random value (`openssl rand -base64 32`). This is the
   **access code** people type in the app; anyone with it can use the server, so hand it out like a
   Wi-Fi password and rotate it (restart the `app` service) when someone leaves.
3. Optional: `MA_EXTENSION_TOKEN` (another random value) is accepted only on the endpoints the
   browser extension uses (see `services/api/app/security.py`, `EXTENSION_SCOPE`); the desktop app
   hands its own access code to the extension, so this is only needed for extension-only users.
4. On each computer: Lumi > Settings > Advanced > **Use a team server**: the address
   (`lumi.yourcompany.com`, `https://` is added) and the access code. The app then starts no engine
   of its own; "Run Lumi on this computer again" switches back. The extension pairs with the same
   server automatically through the desktop app; extension-only users enter it under Options >
   "For IT teams".
5. Bots run on the server with its bundled Chromium (`MA_BROWSER_EXECUTABLE` / Playwright); size
   `MA_MAX_CONCURRENT_BOTS` for the number of simultaneous meetings (each bot needs about 1 CPU
   core and 600 MB RAM while transcribing, more with local models; a GPU host is recommended for
   the language model with more than a handful of users).

Data stays on the server: meetings, transcripts, notes and memory are in its database, so back it
up as below. Desktop apps keep only their settings (`settings.json`, which holds the access code;
the file is readable by the user only).

## Backups
```bash
# database (meetings, transcripts, settings, memory)
docker compose exec -T postgres pg_dump -U lumi -Fc lumi > lumi-$(date +%F).dump
# restore
docker compose exec -T postgres pg_restore -U lumi -d lumi --clean < lumi-YYYY-MM-DD.dump
# app data (browser profiles for signed-in bots, generated session key)
docker run --rm -v lumi_app-data:/d -v "$PWD":/b alpine tar czf /b/app-data.tgz -C /d .
```
Models (`ollama`, `models` volumes) can be re-downloaded and don't need backups.

## Local development
See the README "Development" section: `make setup`, `make dev`, `make test`.

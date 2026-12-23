# Deployment

## Quick start (any Linux/macOS/Windows host with Docker)
```bash
git clone https://github.com/meetmind-ai/meetmind-ai && cd meetmind-ai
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

## Backups
```bash
# database (meetings, transcripts, settings, memory)
docker compose exec -T postgres pg_dump -U meetmind -Fc meetmind > meetmind-$(date +%F).dump
# restore
docker compose exec -T postgres pg_restore -U meetmind -d meetmind --clean < meetmind-YYYY-MM-DD.dump
# app data (browser profiles for signed-in bots, generated session key)
docker run --rm -v meetmind_app-data:/d -v "$PWD":/b alpine tar czf /b/app-data.tgz -C /d .
```
Models (`ollama`, `models` volumes) can be re-downloaded and don't need backups.

## Local development
See the README "Development" section: `make setup`, `make dev`, `make test`.

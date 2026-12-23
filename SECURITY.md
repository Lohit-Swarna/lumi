# Security policy

## Reporting a vulnerability
Please report security problems privately through GitHub's "Report a vulnerability" (Security tab) on the
project repository, not in public issues. Include steps to reproduce, the affected component
(`services/api`, `apps/extension`, `apps/desktop`, ...) and version. We aim to acknowledge within 3
working days and to publish a fix and advisory once a release is available.

## Supported versions
Only the latest release receives security fixes.

## Scope and design
The security and privacy model is documented in `docs/security/privacy.md`. In short: all AI processing
is local, no telemetry, authentication via admin password and API token, consent-gated capture,
SSRF-guarded web fetching, retention and deletion controls. Recording laws differ by country: you are
responsible for informing participants.

## Hardening checklist for operators
- Set `MA_ADMIN_PASSWORD`, `MA_API_TOKEN`, `MA_SECRET_KEY`, `POSTGRES_PASSWORD`, `SEARXNG_SECRET`.
- Expose only Caddy (`--profile proxy`) on public interfaces; keep 8000/3000 firewalled.
- Use a dedicated account for the meeting bot, never a personal one.
- Keep images updated (`docker compose pull && docker compose up -d --build`).

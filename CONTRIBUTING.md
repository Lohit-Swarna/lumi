# Contributing to MeetMind AI

Thanks for helping! MeetMind AI is Apache-2.0 licensed; by contributing you agree your work is released
under the same license.

## Ground rules
- **Open source only.** No proprietary or paid AI APIs, no telemetry, no remote code. New dependencies
  must be OSI-licensed and permissive (MIT, BSD, Apache-2.0, ISC, MPL-2.0 for unmodified files, OFL for
  fonts). Add them to `docs/licensing/THIRD_PARTY_LICENSES.md` and regenerate SBOMs (`make sbom`).
- **Models and voices** need a license check before they become a default (`docs/licensing/MODELS.md`,
  `VOICES.md`). Never commit weights.
- **The contract** between components is `docs/architecture/interfaces.md`. Change it in the same pull
  request as the backend and every client that uses it.
- **Honesty.** Don't claim platform features that aren't tested; mark experimental paths as such and
  update `PROJECT_STATUS.md`.
- **Respect platforms and people.** Never add code that bypasses waiting rooms, admission, sign-in or
  consent.

## Layout
| Path | What | Tests |
|---|---|---|
| `services/api` | FastAPI backend, agents, voice, search, meeting bots | `make test-api` |
| `apps/website` | marketing site | `npm test` |
| `apps/dashboard` | web dashboard | `npm test` |
| `apps/extension` | Chrome MV3 extension | `npm test`, `npm run test:e2e` |
| `apps/desktop` | Tauri desktop app | `npm test`, `cargo test` |
| `packages/ui` | design tokens and logo | - |
| `tests/integration` | cross-component tests against a running stack | `make test-integration` |
| `infrastructure` | Dockerfiles, Caddy, SearXNG, Postgres | `make smoke` |

## Workflow
1. `make setup`, then `make dev` (stand-in models, no downloads) or `make up` (real models).
2. Keep commits focused; run the tests for what you touched (CI runs all of them).
3. Selector changes for Meet/Teams go in `services/api/app/meetings/google_meet.py` / `teams.py` and
   `apps/extension/src/content/meetSelectors.ts`; update the mock pages if the flow changed.

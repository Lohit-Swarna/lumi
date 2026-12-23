<p align="center"><img src="packages/ui/mascot.svg" width="120" alt="Lumi"></p>

# Lumi

**Your meeting companion that asks before it joins.** Lumi is a small glowing orb that lives on the edge of
your screen. When you join a meeting it asks *"Hey, can I join in?"*, then takes notes, answers when
someone says *"Hey Lumi"* (with links to where it found things), translates and writes the summary.
Everything runs on your own computer. Free and open source (Apache-2.0).

| | |
|---|---|
| ![Lumi website](apps/website/screenshots/desktop-dark-hero.png) | ![Lumi asking to join](apps/desktop/screenshots/11-asking-desktop.png) |

## For users
1. Download Lumi for your computer and open it. There is nothing else to install.
2. On first launch Lumi sets itself up (one-time download, about 3-4 GB) and asks how it should join meetings.
3. Join your meeting as usual. Lumi asks, you choose.

**Join permissions** (change any time, per app too):

| Level | What Lumi does |
|---|---|
| Always ask (default) | "Hey, can I join in?" Join / Not now |
| Join without asking | Joins and shows a notice with one-click Leave |
| Join meetings on my calendar, ask for the rest | Uses your private calendar link |
| Join quietly | Listens and takes notes, never speaks or posts |
| Never join | Paused; or pause for an hour / until tomorrow |

How Lumi joins: **listening on your computer** (any meeting app; nobody else sees a bot) or as a
**visible participant** in Google Meet and Microsoft Teams, where it introduces itself as an AI assistant
and waits to be admitted. A Chrome extension adds the same companion to Google Meet in the browser.

Installers: built by `.github/workflows/desktop-release.yml` for macOS (Apple Silicon, Intel), Windows and
Linux. **Only the Linux build has been built and run so far**; see PROJECT_STATUS.md.

## For developers and self-hosters
| Path | What |
|---|---|
| `apps/desktop` | The Lumi app (Tauri): companion orb, onboarding, meeting detection, local audio capture, tray; bundles the engine |
| `services/api` | The engine (FastAPI): agents, speech, research, memory, companion policy, model setup, meeting bots |
| `apps/extension` | Chrome extension for Google Meet |
| `apps/dashboard` | Full dashboard (served by the engine; opened from the app) |
| `apps/website` | Marketing site |
| `packages/ui` | Brand, tokens, mascot |
| `infrastructure`, `docker-compose.yml` | Optional server deployment (Postgres, Valkey, Caddy) |

Technology, models and licences are documented in `docs/` (the website deliberately doesn't name them):
architecture `docs/architecture/`, desktop runtime `docs/architecture/runtime.md`, contract
`docs/architecture/interfaces.md`, integrations `docs/integrations/`, licences `docs/licensing/`,
server deployment `docs/deployment.md`.

```bash
make setup && make test      # all suites
make dev                     # engine with stand-in models + dashboard
cd apps/desktop && npm run tauri dev
```

Lumi is an independent project, not affiliated with Google, Microsoft, Zoom or Botato.

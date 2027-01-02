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
1. Download Lumi for your computer (Mac, Windows or Linux) and open it. There is nothing else to install.
2. Continue with Google, GitHub, Microsoft or Claude. Google and Microsoft can also show Lumi your upcoming meetings.
3. Lumi sets itself up (one-time download, about 3-6 GB, sized to your computer) and asks how it should join.
   The optional Chrome extension connects to the app by itself; there is nothing to type.
4. Join your meeting as usual. Lumi asks, you choose.

**Join permissions** (change any time, per app too):

| Level | What Lumi does |
|---|---|
| Always ask (default) | "Hey, can I join in?" Join / Not now |
| Join without asking | Joins and shows a notice with one-click Leave |
| Join meetings on my calendar, ask for the rest | Uses your private calendar link |
| Join quietly | Listens and takes notes, never speaks or posts |
| Never join | Paused; or pause for an hour / until tomorrow |

How Lumi joins: by default as a **visible participant** in Google Meet, Microsoft Teams and Zoom, named "Lumi" with an orb as its camera, where it
introduces itself in chat as an AI assistant and waits to be admitted; for any other app it **listens on your
computer**. You can pick one way in settings. Make sure everyone on the call is OK with being transcribed.

**In the call:** ask "Lumi, …" or type @Lumi; answers come in the chat (spoken answers are optional).
Lumi asks you before it searches the web. "Lumi, draft a plan…" or `/doc` starts a doc, "put this on a
whiteboard" or `/board` starts a whiteboard, and "Lumi, share a recap" posts notes and action items.
Type `/` commands in the call's chat, or in Lumi's Ask box where a list opens as you type: `/summary`,
`/actions`, `/recap` (drafts the follow-up email for you; Lumi never sends it), `/translate hi`, `/search`, `/web`,
`/stop` and `/help`.

**After the call:** every meeting has its own page with notes, action items, docs, whiteboard, transcript and
answers, all editable and exportable. "Ask your meetings" answers questions about past calls with links to the
moment it came from. Lumi keeps transcripts and notes, never audio. A Chrome extension adds the same companion to Google Meet in the browser.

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

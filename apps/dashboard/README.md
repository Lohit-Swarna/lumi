# MeetMind AI dashboard

The web dashboard for MeetMind AI, the open-source, self-hosted meeting assistant. It talks to the
backend in `services/api` through the contract in [`docs/architecture/interfaces.md`](../../docs/architecture/interfaces.md)
and is embedded by the desktop app.

Vite + React 19 + TypeScript (strict) + Tailwind CSS v4, react-router, Radix primitives (shadcn/ui style,
local components in `src/components/ui`), motion for restrained transitions, cmdk for the command palette and
lucide icons. Design tokens and the logo come from [`packages/ui`](../../packages/ui). Fonts (Inter, JetBrains Mono)
are self-hosted; the app makes no external requests and has no analytics.

![Overview, dark](screenshots/overview-dark.png)

## Quick start

```bash
cd apps/dashboard
npm install
npm run dev            # http://localhost:5173, proxies /api and /mock to http://localhost:8000
```

Point the dev proxy at another backend with `MEETMIND_API`:

```bash
MEETMIND_API=http://127.0.0.1:8100 npm run dev
```

### Demo data (no backend needed)

```bash
npm run dev:demo       # same as VITE_DEMO=1 npm run dev
```

or open any page with `?demo=1` (remembered for the browser tab; `?demo=0` turns it off). In demo mode the
API client answers every contract endpoint from in-browser fixtures (`src/lib/demo`), keeps changes in memory
for the session, and simulates a live meeting: transcript lines stream in (with translations), the agents
report activity, a question becomes a suggestion that waits for approval, running notes update, model pulls
report progress. A "Demo data" badge is shown in the sidebar. `?demo=1&auth=1` shows the login page.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `npm run dev:demo` | Dev server (real backend / demo data) |
| `npm run build` | Type-check (`tsc -b`) and build to `dist/` |
| `npm run preview` | Serve the build |
| `npm test` | Vitest + Testing Library (jsdom) |
| `npm run typecheck` | TypeScript only |
| `npm run screenshots -- --base http://localhost:5173 [--live <meetingId>]` | Dark and light screenshots of every page into `screenshots/` with playwright-core (`--chromium` or `CHROMIUM` for the browser path, default `/opt/chromium/chromium`) |
| `node scripts/smoke-real-backend.mjs <mockMeetingId> [dashboardUrl]` | Smoke test against a running backend: every page, degraded states, and a live round trip through the test-room simulator |

## Pages

| Route | Page | Endpoints |
| --- | --- | --- |
| `/` | Overview: stats tiles with sparklines, 7-day activity chart, live meetings, recent answers with sources, join form, test rooms | `GET /api/stats`, `GET /api/meetings`, `GET /api/meetings/{id}`, `POST /api/meetings`, `POST /api/meetings/test` |
| `/meetings` | History: search, platform / status / mode filters, per-row menu (open, transcript, summary, export, delete with confirmation), join dialog | `GET/POST/DELETE /api/meetings…`, `GET …/export` |
| `/meetings/:id` | Live meeting: streaming transcript with speakers, chat lines and translations; suggestion cards (Approve to chat / Approve with voice / Dismiss); answers with numbered citations where cited sentences are marked as retrieved and "My take:" is set apart as interpretation; agent activity rail; participants; running notes; private ask box; leave with confirmation; test-room simulator; recording indicator; speaking indicator | `GET /api/meetings/{id}`, `GET /api/activity`, `WS /api/ws`, `POST …/approve`, `…/dismiss`, `…/ask`, `…/stop`, `…/simulate` |
| `/transcripts/:id` | Transcript viewer: search with match navigation (Enter / Shift+Enter), speaker filter, jump to time, translations toggle, copy, export md/txt/srt/json, talk time per speaker | `GET /api/meetings/{id}`, `GET …/export` |
| `/summaries/:id` | Minutes: overview, topics, key points, decisions, action items with owners and due dates, open questions; regenerate; copy as Markdown | `GET /api/meetings/{id}`, `POST …/summary` |
| `/searches` | Search history: cache hit rate, latency, expandable ranked results with scores | `GET /api/searches` |
| `/sources` | Sources & references: times cited, which meetings, last cited, top domains | `GET /api/sources` |
| `/activity` | Agent monitor: all eleven agents, filters by agent / meeting / status, durations, live mode, per-agent averages | `GET /api/activity`, `WS activity` |
| `/settings` | Assistant, Models (with "Pull model" and live `model_pull` progress), Audio (VAD), Language & translation, Web search, Privacy & data (retention, consent, delete a meeting's memory, delete all data with a typed confirmation), Chrome extension setup | `GET/PUT /api/settings`, `GET /api/models`, `POST /api/models/pull`, `DELETE …/memory`, `DELETE /api/data?confirm=true` |
| `/health` | System health: every component with status, details and a copyable fix hint; auto-refresh every 10 s | `GET /api/health` |
| `/playground` | Ask / translate / speak / transcribe without a meeting | `POST /api/assistant/*` |
| login | Shown when `GET /api/auth/status` says auth is required: admin password (`POST /api/auth/login`) or a pasted API token | `GET /api/auth/status`, `POST /api/auth/login` |

Press **Ctrl+K** (or **⌘K**) anywhere for the command palette: pages, meetings, transcripts, theme switch, open a test room.

## How it works

- `src/lib/types.ts`: every contract object and the discriminated union of WebSocket events.
- `src/lib/api.ts`: typed client. Adds `Authorization: Bearer <token>` from `localStorage["meetmind.token"]`; on
  401 it emits `meetmind:unauthorized` and the app shows the login page. A 404/405, or an HTML answer (an older
  server serving the SPA for unknown paths), counts as "endpoint not available" (`isUnsupported`).
- `src/lib/events.ts`: `subscribe()` / `useEvents()` with reconnect and backoff; in demo mode the simulator is used.
- `src/lib/meetingReducer.ts`: pure reducer that applies live events (segments, segment updates, interactions,
  suggestions, activity, notes, summary, speaking) to a meeting view.
- `src/lib/citations.ts`: splits answers into sentences and classifies them as cited facts, "My take:" interpretation
  or plain text; `src/components/Answer.tsx` renders them.
- `src/lib/settings.ts`: deep merge, minimal diff (the PUT body) and path updates for the settings form.
- `src/lib/demo/`: fixtures and the in-browser fake server.

### Older backends

Endpoints that an older backend lacks degrade instead of failing: Overview computes meeting counts from
`/api/meetings` and marks the other stats as needing a newer server; Searches, Sources and Agent activity show
an explanatory empty state; Settings shows the documented defaults read-only; the live meeting view hides the
activity rail; Health marks components the server does not report as "Not reported".

## Theme and accessibility

Dark by default with a light theme (sidebar toggle or command palette). The choice is saved in
`localStorage["meetmind.theme"]`; with no choice the system preference is followed, and an inline script applies
it before first paint. Everything is keyboard reachable with visible focus rings, dialogs and menus are Radix
primitives, and `prefers-reduced-motion` disables animation. The layout collapses to an icon rail on tablets and
a drawer on phones.

## Extension

Settings > Chrome extension shows the server URL and token to paste into the MeetMind extension. Set
`VITE_DOCS_URL` at build time to link the install guide.

## Licences

All runtime dependencies are MIT (React, react-router, Radix, motion, cmdk, clsx, tailwind-merge) or ISC
(lucide-react); fonts are SIL OFL 1.1. Build and test tools are MIT or Apache-2.0 (TypeScript, playwright-core);
lightningcss (MPL-2.0, used by Vite/Tailwind at build time) and a few BlueOak-1.0.0 utilities are dev-only and not
shipped in the bundle.

# MeetMind AI website

The public marketing site for MeetMind AI: a single static page (hero, features, how it works, an
interactive simulated demo, privacy, pricing, technology, install, desktop downloads, FAQ).

Stack: Vite, React 19, TypeScript (strict), Tailwind CSS v4 (`@tailwindcss/vite`), Motion, lucide-react
and two Radix primitives (Tabs, Accordion). Design tokens come from `packages/ui` (imported by relative
path in `src/styles.css`); the logo is copied to `public/logo.svg` and `public/favicon.svg`.

## Develop

```bash
cd apps/website
npm install
npm run dev          # http://localhost:5173
```

## Build and test

```bash
npm run build        # tsc (strict) + vite build -> dist/
npm test             # vitest: demo script/state machine and local-server detection
npm run preview      # serves dist/ on http://localhost:4173
```

Review screenshots (desktop 1440 px and mobile 390 px, dark and light, plus the demo at several points)
are taken with `playwright-core` and a local Chromium against `npm run preview`:

```bash
npm run preview &
node scripts/screenshots.mjs                 # writes screenshots/*.png
CHROMIUM_PATH=/path/to/chrome node scripts/screenshots.mjs http://localhost:4173/
node scripts/og-image.mjs                    # regenerates public/og.png and public/apple-touch-icon.png
```

## Deploy

`dist/` is plain static files; serve it from any static server. Example Caddyfile:

```
meetmind.example.org {
	root * /srv/meetmind-website/dist
	encode zstd gzip
	file_server
	header /assets/* Cache-Control "public, max-age=31536000, immutable"
	header {
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
	}
}
```

The production build injects a Content-Security-Policy `<meta>` tag (see `vite.config.ts`). It allows
only same-origin resources plus `connect-src http://localhost:8000 http://127.0.0.1:8000` for the
optional "Try with my local server" check. Fonts are self-hosted (`@fontsource-variable/*`); the page
makes no third-party requests, has no analytics and sets no cookies. The theme choice is the only thing
stored (`localStorage["mm-theme"]`).

`og:image` is the relative path `/og.png`. Some link-preview crawlers need an absolute URL: once the
production domain is known, change the two `/og.png` references in `index.html` to the full address.

## Configuration

**The GitHub URL lives in one place: `src/config.ts` (`GITHUB_URL`).** It is a placeholder until the
repository is published; every GitHub link on the page (header, hero, pricing, install commands, docs,
license and footer links) is derived from it. The same file holds `LOCAL_API_URL`
(`http://localhost:8000`) used by the demo's local-server mode.

## The demo

- `src/demo/script.ts`: the scripted call. A script is a sorted list of timed events; the visible state
  at time `t` is a pure fold of all events up to `t` (`stateAt`), which makes play, pause, restart and
  skip trivial and keeps it unit-testable. Four presets (latest Python, pgvector indexes, a recap
  without search, a translation), with transcript translations into Spanish and Hindi.
- `src/demo/usePlayer.ts`: a requestAnimationFrame clock.
- `src/demo/DemoApp.tsx`: the UI, code-split (`React.lazy`) into its own chunk.
- `src/demo/localServer.ts` + `LocalConsole.tsx`: "Try with my local server". It calls
  `GET /api/health` with a 1.5 s timeout and, when a server answers, `POST /api/assistant/ask`
  (contract: `docs/architecture/interfaces.md`). Failures (CORS, connection refused, private-network
  blocking, timeouts, 401 with `MA_API_TOKEN`) are reported as such; nothing is simulated in this mode.
  If your API restricts origins, add the site's origin to the backend's CORS setting
  (`cors_origins` in `services/api/app/config.py`, default `*`).

The demo is labelled as simulated everywhere it appears; no microphone is used and no audio leaves the
browser.

## Accessibility and motion

Semantic landmarks and headings, a skip link, visible focus rings, keyboard-operable controls
(Radix Tabs/Accordion, toggle groups with `aria-pressed`), alt text/labels for visuals, and
`prefers-reduced-motion` support (reveals become static, the hero shows its final frame). Small text
meets WCAG AA: `src/styles.css` nudges the shared "faint" gray and the light theme's accent colors,
which measure below 4.5:1 in `packages/ui/tokens.css` (candidates to upstream).

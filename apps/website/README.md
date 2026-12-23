# Lumi website

The public marketing site for Lumi, the meeting companion: a single static page (hero with the animated
companion, how it works, permission levels, features, an interactive simulated demo, privacy, pricing,
downloads, FAQ).

Copy rule (from `packages/ui/brand.md`): the site never names the technology behind Lumi. No engine,
model, library or infrastructure names, no install commands. `src/noTechWords.test.tsx` enforces this on
the rendered page and on every source string, `index.html` and `public/` file.

Stack (developer docs only, never on the page): Vite, React 19, TypeScript (strict), Tailwind CSS v4,
Motion, lucide-react and two Radix primitives (Tabs, Accordion). Design tokens come from `packages/ui`
(imported by relative path in `src/styles.css`). Fonts are self-hosted (`@fontsource-variable/*`).

## Develop, build and test

```bash
cd apps/website
npm install
npm run dev              # http://localhost:5173
npm test                 # vitest: demo state machine, OS detection, no-technology-words check
npm run build            # tsc (strict) + vite build -> dist/ (absolute /assets paths)
npm run build:relative   # same with --base ./ : dist/ works from any sub-path (previews, file shares)
npm run preview          # serves dist/ on http://localhost:4173
```

Every URL in the page and in `index.html` is relative (`./favicon.svg`, `./og.png`, in-page `#anchors`),
so the `--base ./` build runs unchanged from any folder. Vite prints a harmless warning that
`theme-init.js` "can't be bundled without type=module": it is a tiny classic script that sets the theme
class before first paint (the CSP forbids inline scripts) and is copied as-is from `public/`.

Review screenshots (desktop 1440 px and mobile 390 px, dark and light, the permission cards and the demo
mid-play) are taken with `playwright-core` and a local Chromium. The script also fails loudly on page
errors, failed or non-local requests and horizontal overflow:

```bash
npm run preview &
node scripts/screenshots.mjs                         # writes screenshots/*.png
node scripts/screenshots.mjs http://host/sub/path/   # e.g. a --base ./ build served from a sub-path
node scripts/og-image.mjs   # regenerates public/og.png and public/apple-touch-icon.png from packages/ui
```

## Configuration: downloads and GitHub

**All outbound links live in `src/config.ts`.** `GITHUB_URL` is a placeholder until the repository is
public. `DOWNLOAD_URLS` holds one entry per installer (macOS Apple Silicon, macOS Intel, Windows, Linux
.deb, Linux AppImage, Chrome extension). An empty string means "not published yet": that platform shows
"Coming soon", and the hero's "Download for ..." button scrolls to the downloads section instead.
macOS and Windows are empty by default; Linux and the Chrome extension point to the releases page.

The hero button detects the visitor's system (`src/lib/os.ts`, unit tested): macOS gets the Apple
Silicon build, Windows and Linux their installers, phones and unknown systems a neutral "Download Lumi".

## The demo

- `src/demo/script.ts`: the scripted call. A script is a sorted list of timed events; the visible state
  at time `t` is a pure fold of all events up to `t` (`stateAt`). Lumi asks to join ("Hey, can I join
  in?"), joins after Join (the visitor can press Join or Not now; otherwise the demo presses Join),
  introduces itself as an AI, listens, answers a "Hey Lumi" question (looking it up on the web when
  needed, with numbered sources) and writes the notes. Four questions, Spanish and Hindi translations.
- `src/demo/usePlayer.ts`: a requestAnimationFrame clock with play, pause, seek, restart, skip.
- `src/demo/DemoApp.tsx`: the UI, code-split into its own chunk. Labelled "Simulated demo"; no
  microphone, no network.

## The mascot

`src/components/Mascot.tsx` draws Lumi from the shapes of `packages/ui/mascot.svg`; its states (idle
breathing and blinking, asking, listening, thinking, speaking, paused) are pure CSS in `src/styles.css`
and settle into still poses with `prefers-reduced-motion`.

## Deploy

`dist/` is plain static files. The production build injects a Content-Security-Policy `<meta>` tag
(`vite.config.ts`) that allows same-origin resources only. The page makes no third-party requests, has
no analytics and sets no cookies; the theme choice is the only thing stored (`localStorage["mm-theme"]`).
`og:image` is the relative `./og.png`; some link-preview crawlers need an absolute URL, so change it in
`index.html` once the production domain is known.

## Accessibility

Semantic landmarks and headings, a skip link, visible focus rings, keyboard-operable controls (the
permission levels are a radio group with arrow keys; Radix Tabs and Accordion; toggle groups with
`aria-pressed`), labels for illustrations, live regions for changing previews, and reduced-motion support.

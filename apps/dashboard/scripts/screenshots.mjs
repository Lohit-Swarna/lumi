#!/usr/bin/env node
/**
 * Screenshot every dashboard page in dark and light themes with playwright-core.
 *
 *   node scripts/screenshots.mjs [--base http://localhost:4173] [--out screenshots] [--only overview,meetings]
 *                                [--live <meetingId>] [--chromium /path/to/chrome] [--width 1440] [--height 900]
 *
 * Pages whose endpoints are not on the backend yet are captured with `?demo=1` (in-browser fixture data).
 * `--live <id>` also captures the real live meeting view of that meeting id against the real backend.
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") ? "1" : all[i + 1] ?? "1"]] : acc), []),
);
const BASE = args.base ?? "http://localhost:5173";
const OUT = resolve(args.out ?? "screenshots");
const EXE = args.chromium ?? process.env.CHROMIUM ?? "/opt/chromium/chromium";
const W = Number(args.width ?? 1440);
const H = Number(args.height ?? 900);
const only = args.only ? new Set(args.only.split(",")) : null;
const themes = (args.themes ?? "dark,light").split(",");

/** name, path, wait-for text, optional action before the shot, full page? */
const PAGES = [
  { name: "overview", path: "/?demo=1&detect=0", wait: "Recent answers" },
  // the live "Hey, can I join in?" toast arrives about 6 s after the page opens
  { name: "overview-join-prompt", path: "/?demo=1", wait: "Recent answers", waitFor: "Weekly product sync", settle: 700 },
  { name: "overview-setup", path: "/?demo=1&setup=1&detect=0", wait: "Download now" },
  { name: "meetings", path: "/meetings?demo=1&detect=0", wait: "Spring launch review" },
  { name: "live-meeting-demo", path: "/meetings/a1f3c9d2?demo=1&detect=0", wait: "Suggested answer", settle: 4500 },
  { name: "meeting-docs", path: "/meetings/a1f3c9d2?demo=1&detect=0&tab=docs", wait: "Launch evening run of show", settle: 800 },
  { name: "meeting-whiteboard", path: "/meetings/a1f3c9d2?demo=1&detect=0&tab=board", wait: "Venue options", settle: 800 },
  { name: "meeting-ended", path: "/meetings/b7e21f04?demo=1&detect=0&tab=actions", wait: "Spring launch review" },
  { name: "ask", path: "/ask?demo=1&detect=0", wait: "Ask your meetings" },
  { name: "transcript", path: "/transcripts/b7e21f04?demo=1&detect=0&q=catalog", wait: "Spring launch review" },
  { name: "summaries", path: "/summaries/b7e21f04?demo=1&detect=0", wait: "Action items", full: true },
  { name: "searches", path: "/searches?demo=1&detect=0", wait: "Search history", expandFirst: true },
  { name: "sources", path: "/sources?demo=1&detect=0", wait: "times cited" },
  { name: "activity", path: "/activity?demo=1&detect=0", wait: "Agent activity" },
  { name: "settings-joining", path: "/settings?demo=1&detect=0#joining", wait: "When a meeting starts", height: 1900 },
  { name: "settings", path: "/settings?demo=1&detect=0", wait: "Assistant", full: true },
  { name: "health", path: "/health?demo=1&detect=0", wait: "Language model" },
  { name: "playground", path: "/playground?demo=1&detect=0", wait: "Playground" },
  { name: "login", path: "/?demo=1&detect=0&auth=1", wait: "Sign in", clearToken: true },
  { name: "command-palette", path: "/?demo=1&detect=0", wait: "Recent answers", palette: true },
  { name: "tablet-live-meeting", path: "/meetings/a1f3c9d2?demo=1&detect=0", wait: "Suggested answer", width: 900, height: 1100, settle: 2000 },
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: EXE, args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"] });

async function shoot(p, theme) {
  const ctx = await browser.newContext({
    viewport: { width: p.width ?? W, height: p.height ?? H },
    deviceScaleFactor: 1,
    colorScheme: theme === "light" ? "light" : "dark",
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(([t, clear]) => {
    localStorage.setItem("lumi.theme", t);
    if (clear) localStorage.removeItem("lumi.token");
  }, [theme, !!p.clearToken]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error(`  [${p.name}] page error:`, e.message));
  await page.goto(BASE + p.path, { waitUntil: "networkidle" });
  if (p.wait) await page.getByText(p.wait, { exact: false }).first().waitFor({ timeout: 15000 });
  if (p.waitFor) await page.getByText(p.waitFor, { exact: false }).first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(p.settle ?? 900);
  if (p.expandFirst) {
    await page.locator("[data-expand]").first().click();
    await page.waitForTimeout(300);
  }
  if (p.palette) {
    await page.keyboard.press("Control+K");
    await page.waitForTimeout(400);
  }
  if (p.action) await p.action(page);
  if (p.full) {
    // The app scrolls inside <main>, so grow the viewport to the content height instead of using fullPage.
    const h = await page.evaluate(() => {
      const m = document.getElementById("main");
      return m ? m.scrollHeight + (window.innerHeight - m.clientHeight) : document.body.scrollHeight;
    });
    await page.setViewportSize({ width: p.width ?? W, height: Math.min(Math.max(h, H), 5000) });
    await page.waitForTimeout(300);
  }
  const file = join(OUT, `${p.name}-${theme}.png`);
  await page.screenshot({ path: file });
  console.log("saved", file);
  await ctx.close();
}

const list = PAGES.filter((p) => !only || only.has(p.name));
if (args.live) list.push({ name: "live-meeting-real", path: `/meetings/${args.live}`, wait: "Transcript", settle: 1500 });
for (const p of list) for (const t of themes) await shoot(p, t);
await browser.close();

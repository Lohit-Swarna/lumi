#!/usr/bin/env node
// Before/after screenshots of first setup (desktop onboarding) and the meeting page (dashboard demo data).
//   node shots.mjs <before|after> <outDir>   (dashboard on :5173, desktop pages on :1420)
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const [, , which = "after", out = "shots"] = process.argv;
const require = createRequire(join(process.cwd(), "apps/dashboard/package.json"));
const { chromium } = require("playwright-core");
mkdirSync(out, { recursive: true });

const D = "http://localhost:5173";
const O = "http://localhost:1420/onboarding.html";
const onboarding =
  which === "before"
    ? [["welcome", "welcome"], ["privacy", "privacy"], ["setup", "setup"], ["download", "download"], ["permissions", "permissions"], ["joining", "joining"], ["finish", "finish"]]
    : [["welcome", "welcome"], ["get-ready", "privacy&dl=none"], ["get-ready-downloading", "privacy"], ["download", "download"], ["almost-done-mac", "prefs"], ["almost-done-linux", "prefs&os=linux"]];
const meeting = [
  ["meeting-ended", "/meetings/b7e21f04?demo=1&detect=0", 1300],
  ["meeting-ended-transcript", "/meetings/b7e21f04?demo=1&detect=0&tab=transcript", 900],
  ["meeting-live", "/meetings/a1f3c9d2?demo=1&detect=0", 900],
];

const browser = await chromium.launch({ args: ["--no-sandbox", "--font-render-hinting=none"] });
try {
  let n = 0;
  for (const [name, step] of onboarding) {
    const page = await browser.newPage({ viewport: { width: 920, height: 640 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    await page.goto(`${O}?step=${step}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(out, `setup-${String(++n).padStart(2, "0")}-${name}.png`) });
    await page.close();
  }
  for (const theme of ["dark", "light"]) {
    for (const [name, path, h] of meeting) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: h }, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: "reduce" });
      await ctx.addInitScript((t) => localStorage.setItem("lumi.theme", t), theme);
      const page = await ctx.newPage();
      await page.goto(D + path, { waitUntil: "networkidle" });
      await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 20000 });
      await page.waitForTimeout(name === "meeting-live" ? 3500 : 1200);
      if (name === "meeting-ended-transcript" && which === "after") {
        await page.getByRole("searchbox", { name: "Find in the transcript" }).fill("redis");
        await page.waitForTimeout(400);
      }
      await page.screenshot({ path: join(out, `${name}-${theme}.png`) });
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}

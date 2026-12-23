// Renders packages/ui/logo.svg into the toolbar/store icons (public/icons/icon-{16,32,48,128}.png)
// with headless Chromium. The PNGs are committed, so this only needs to run when the logo changes.
// CHROMIUM=/path/to/chrome overrides the browser (default /opt/chromium/chromium).
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const logo = resolve(root, "../../packages/ui/logo.svg");
const svg = readFileSync(logo, "utf8");
mkdirSync(resolve(root, "public/icons"), { recursive: true });
copyFileSync(logo, resolve(root, "public/logo.svg"));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/opt/chromium/chromium", args: ["--no-sandbox"] });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  // small sizes: thicker stroke so the waveform M stays legible
  const tuned = size <= 32 ? svg.replace('stroke-width="5"', 'stroke-width="6.5"') : svg;
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${tuned.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`,
  );
  await page.locator("svg").screenshot({ path: resolve(root, `public/icons/icon-${size}.png`), omitBackground: true });
  console.log(`icon-${size}.png`);
}
await browser.close();

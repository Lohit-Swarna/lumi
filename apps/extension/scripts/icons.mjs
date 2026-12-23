// Renders packages/ui/app-icon.svg (the Lumi app icon) into the toolbar/store icons
// (public/icons/icon-{16,32,48,128}.png) with headless Chromium, and copies the mascot orb used in the UI.
// The PNGs are committed, so this only needs to run when the icon changes.
// CHROMIUM=/path/to/chrome overrides the browser (default /opt/chromium/chromium).
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ui = resolve(root, "../../packages/ui");
const icon = resolve(ui, "app-icon.svg");
const svg = readFileSync(icon, "utf8");
mkdirSync(resolve(root, "public/icons"), { recursive: true });
copyFileSync(icon, resolve(root, "public/logo.svg"));
copyFileSync(resolve(ui, "mascot.svg"), resolve(root, "public/mascot.svg"));

/**
 * At toolbar sizes the orb and its eyes get too small to read, so the 16 and 32 px icons drop the outer glow
 * and draw the orb (and eyes) 30 % larger inside the same rounded square.
 */
function tuned(size) {
  if (size > 32) return svg;
  return svg
    .replace(/<circle cx="512" cy="512" r="380" fill="url\(#glow\)"\/>/, "")
    .replace('<circle cx="512" cy="512" r="270"', '<g transform="translate(512 512) scale(1.3) translate(-512 -512)"><circle cx="512" cy="512" r="270"')
    .replace("</svg>", "</g></svg>");
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/opt/chromium/chromium", args: ["--no-sandbox"] });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  const s = tuned(size).replace(/<!--[\s\S]*?-->\s*/, "");
  await page.setContent(`<html><body style="margin:0;background:transparent">${s.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.locator("svg").screenshot({ path: resolve(root, `public/icons/icon-${size}.png`), omitBackground: true });
  console.log(`icon-${size}.png`);
}
await browser.close();

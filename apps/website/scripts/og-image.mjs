// Renders public/og.png (1200x630) and public/apple-touch-icon.png (180x180) with a local Chromium.
//   node scripts/og-image.mjs
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const font = (await readFile(join(root, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"))).toString("base64");
const logo = await readFile(join(root, "public/logo.svg"), "utf8");

const og = `<!doctype html><html><head><style>
@font-face { font-family: Inter; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; background: #0b0b0e; color: #f3f0ea; font-family: Inter; overflow: hidden; position: relative; }
.glow { position: absolute; width: 900px; height: 520px; right: -260px; bottom: -260px; border-radius: 50%;
  background: radial-gradient(closest-side, rgba(167,139,250,.28), rgba(122,162,247,.10) 55%, transparent); filter: blur(30px); }
.wrap { position: absolute; inset: 0; padding: 80px 88px; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 18px; font-size: 30px; font-weight: 600; letter-spacing: -0.02em; }
.brand svg { width: 56px; height: 56px; }
.brand span { color: #8f8d99; font-weight: 500; }
h1 { margin-top: auto; font-size: 76px; line-height: 1.02; letter-spacing: -0.045em; font-weight: 600; max-width: 960px; }
p { margin-top: 28px; font-size: 26px; color: #8f8d99; letter-spacing: -0.01em; }
.line { position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: #26262e; }
</style></head><body><div class="glow"></div><div class="wrap">
<div class="brand">${logo}<div>MeetMind <span>AI</span></div></div>
<h1>The meeting assistant that runs on your own machine.</h1>
<p>Open source &nbsp;·&nbsp; Self-hosted &nbsp;·&nbsp; Cited answers &nbsp;·&nbsp; No paid AI APIs</p>
</div><div class="line"></div></body></html>`;

const icon = `<!doctype html><html><head><style>*{margin:0} body{width:180px;height:180px;background:#111115}
svg{width:180px;height:180px;display:block}</style></head><body>${logo.replace('rx="14"', 'rx="0"').replace('rx="13.5"', 'rx="0"')}</body></html>`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/chromium/chromium",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(og, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: join(root, "public/og.png") });
await page.setViewportSize({ width: 180, height: 180 });
await page.setContent(icon, { waitUntil: "load" });
await page.screenshot({ path: join(root, "public/apple-touch-icon.png") });
await browser.close();
console.log("wrote public/og.png and public/apple-touch-icon.png");

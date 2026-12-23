// Renders public/og.png (1200x630) and public/apple-touch-icon.png (180x180) with a local Chromium,
// from the shared brand assets in packages/ui (mascot.svg and app-icon.svg).
//   node scripts/og-image.mjs
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ui = join(root, "../../packages/ui");
const font = (await readFile(join(root, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"))).toString("base64");
const strip = (svg) => svg.replace(/<!--[\s\S]*?-->/g, "").trim();
const mascot = strip(await readFile(join(ui, "mascot.svg"), "utf8"));
const icon = strip(await readFile(join(ui, "app-icon.svg"), "utf8"))
  // full-bleed square: iOS applies its own rounded mask
  .replace('<rect x="32" y="32" width="960" height="960" rx="224" fill="url(#bg)"/>', '<rect width="1024" height="1024" fill="url(#bg)"/>')
  .replace(/<rect x="33"[^>]*\/>/, "");

const og = `<!doctype html><html><head><style>
@font-face { font-family: Inter; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; background: #0b0b0e; color: #f3f0ea; font-family: Inter; overflow: hidden; position: relative; }
.glow { position: absolute; width: 900px; height: 700px; right: -220px; top: -40px; border-radius: 50%;
  background: radial-gradient(closest-side, rgba(167,139,250,.26), rgba(122,162,247,.08) 60%, transparent); filter: blur(20px); }
.wrap { position: absolute; inset: 0; padding: 76px 84px; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 14px; font-size: 32px; font-weight: 600; letter-spacing: -0.02em; }
.brand svg { width: 48px; height: 48px; }
h1 { margin-top: auto; font-size: 72px; line-height: 1.02; letter-spacing: -0.045em; font-weight: 600; max-width: 640px; }
p { margin-top: 26px; font-size: 25px; color: #8f8d99; letter-spacing: -0.01em; }
.orb { position: absolute; right: 120px; top: 250px; width: 250px; height: 250px; }
.bubble { position: absolute; right: 330px; top: 170px; background: #111115; border: 1px solid #34343e; border-radius: 16px;
  padding: 22px 26px; width: 300px; box-shadow: 0 24px 60px -20px rgba(0,0,0,.6); }
.bubble b { display: block; font-size: 27px; font-weight: 600; letter-spacing: -0.02em; }
.bubble span { display: block; margin-top: 8px; font-size: 17px; color: #8f8d99; }
.btns { display: flex; gap: 10px; margin-top: 18px; }
.btns i { font-style: normal; font-size: 17px; font-weight: 500; padding: 9px 16px; border-radius: 8px; }
.join { background: #a78bfa; color: #120f1f; } .no { border: 1px solid #26262e; color: #8f8d99; }
.tail { position: absolute; right: -8px; bottom: 34px; width: 15px; height: 15px; background: #111115;
  border-right: 1px solid #34343e; border-top: 1px solid #34343e; transform: rotate(45deg); }
.line { position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: #26262e; }
</style></head><body><div class="glow"></div><div class="wrap">
<div class="brand">${mascot.replace("<svg ", '<svg width="48" height="48" ')}<div>Lumi</div></div>
<h1>The meeting companion that asks before it joins.</h1>
<p>Free &nbsp;·&nbsp; Open source &nbsp;·&nbsp; Runs on your computer</p>
</div>
<div class="bubble"><b>Hey, can I join in?</b><span>Weekly launch sync</span><div class="btns"><i class="join">Join</i><i class="no">Not now</i></div><div class="tail"></div></div>
<div class="orb">${mascot.replace("<svg ", '<svg width="250" height="250" ')}</div>
<div class="line"></div></body></html>`;

const touch = `<!doctype html><html><head><style>*{margin:0} body{width:180px;height:180px;background:#0b0b0e}
svg{width:180px;height:180px;display:block}</style></head><body>${icon}</body></html>`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/chromium/chromium",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(og, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: join(root, "public/og.png") });
await page.setViewportSize({ width: 180, height: 180 });
await page.setContent(touch, { waitUntil: "load" });
await page.screenshot({ path: join(root, "public/apple-touch-icon.png") });
await browser.close();
console.log("wrote public/og.png and public/apple-touch-icon.png");

// Renders public/og.png (1200x630) and public/apple-touch-icon.png (180x180) with a local Chromium,
// from the shared brand assets in packages/ui (mascot.svg and app-icon.svg).
//   node scripts/og-image.mjs
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ui = join(root, "../../packages/ui");
const font = (await readFile(join(ui, "fonts/schibsted-grotesk-latin-wght-normal.woff2"))).toString("base64");
const strip = (svg) => svg.replace(/<!--[\s\S]*?-->/g, "").trim();
const mascot = strip(await readFile(join(ui, "mascot.svg"), "utf8"));
const icon = strip(await readFile(join(ui, "app-icon.svg"), "utf8"))
  // full-bleed square: iOS applies its own rounded mask
  .replace('<rect x="32" y="32" width="960" height="960" rx="224" fill="url(#bg)"/>', '<rect width="1024" height="1024" fill="url(#bg)"/>')
  .replace(/<rect x="33"[^>]*\/>/, "");

const og = `<!doctype html><html><head><style>
@font-face { font-family: Lumi; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 400 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; background: #f6f3ec; color: #1e1c22; font-family: Lumi; overflow: hidden; position: relative; }
.wrap { position: absolute; inset: 0; padding: 72px 84px; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 14px; font-size: 32px; font-weight: 700; letter-spacing: -0.03em; }
h1 { margin-top: auto; font-size: 76px; line-height: 1.02; letter-spacing: -0.035em; font-weight: 700; max-width: 720px; }
h1 em { font-style: normal; background: linear-gradient(100deg, transparent 0.5%, rgba(247,214,92,.6) 1.5%, rgba(247,214,92,.6) 97%, transparent 99.5%) 0 86% / 100% 0.42em no-repeat; }
p { margin-top: 26px; font-size: 25px; color: #5d5864; }
.bubble { position: absolute; right: 84px; top: 120px; background: #1f1c23; color: #f2ede4; border-radius: 12px;
  padding: 22px 26px; width: 320px; box-shadow: 0 24px 50px -24px rgba(60,50,30,.5); }
.bubble b { display: block; font-size: 27px; font-weight: 650; letter-spacing: -0.02em; }
.bubble span { display: block; margin-top: 6px; font-size: 17px; color: #a7a0ac; }
.btns { display: flex; gap: 10px; margin-top: 18px; }
.btns i { font-style: normal; font-size: 17px; font-weight: 500; padding: 9px 16px; border-radius: 8px; }
.join { background: #6f55e8; color: #fff; } .no { border: 1px solid #45404b; color: #a7a0ac; }
.orb { position: absolute; right: 150px; top: 330px; width: 130px; height: 130px; }
</style></head><body><div class="wrap">
<div class="brand">${mascot.replace("<svg ", '<svg width="44" height="44" ')}<div>Lumi</div></div>
<h1>Notes from every call, written <em>while you talk.</em></h1>
<p>Free &nbsp;·&nbsp; Open source &nbsp;·&nbsp; For Windows and Mac</p>
</div>
<div class="bubble"><b>Hey, can I join in?</b><span>Weekly launch sync</span><div class="btns"><i class="join">Join</i><i class="no">Not now</i></div></div>
<div class="orb">${mascot.replace("<svg ", '<svg width="130" height="130" ')}</div>
</body></html>`;

const touch = `<!doctype html><html><head><style>*{margin:0} body{width:180px;height:180px;background:#161419}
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

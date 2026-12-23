// Takes review screenshots of the built site with playwright-core and a local Chromium.
//   npm run build && npm run preview &   # serves dist on http://localhost:4173
//   node scripts/screenshots.mjs [baseUrl]
// Env: CHROMIUM_PATH (default /opt/chromium/chromium). Output: screenshots/*.png
import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const base = process.argv[2] ?? "http://localhost:4173/";
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "screenshots");
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/chromium/chromium",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

async function open(theme, vp, opts = {}) {
  const ctx = await browser.newContext({
    viewport: VIEWPORTS[vp],
    deviceScaleFactor: vp === "mobile" ? 2 : 1,
    colorScheme: theme,
    reducedMotion: opts.reducedMotion ?? "no-preference",
  });
  await ctx.addInitScript((t) => localStorage.setItem("mm-theme", t), theme);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["localhost", "127.0.0.1"].includes(u.hostname)) errors.push(`external request: ${r.url()}`);
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, errors };
}

/** Scroll through the page so every on-scroll reveal has run, then go back to the top. */
async function revealAll(page) {
  const h = await page.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < h; y += 400) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
}

const only = process.env.ONLY;
for (const theme of ["dark", "light"]) {
  for (const vp of ["desktop", "mobile"]) {
    const name = `${vp}-${theme}`;
    if (only && !name.includes(only) && only !== "pages") continue;
    const { ctx, page, errors } = await open(theme, vp);
    await page.waitForTimeout(6500); // let the hero loop reach the answer
    await page.screenshot({ path: join(out, `${name}-hero.png`) });
    await revealAll(page);
    await page.screenshot({ path: join(out, `${name}-full.png`), fullPage: true });
    // overflow check: nothing may be wider than the viewport
    const overflow = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      return [...document.querySelectorAll("body *")]
        .filter((el) => el.getBoundingClientRect().right > w + 1 && getComputedStyle(el).position !== "fixed")
        .filter((el) => !el.closest(".overflow-x-auto, .overflow-hidden, pre"))
        .slice(0, 5)
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 60)}`);
    });
    if (overflow.length) console.log(`[${name}] horizontal overflow:`, overflow);
    if (errors.length) console.log(`[${name}] errors:`, errors);
    await ctx.close();
  }
}

// Demo: mid-play and finished, desktop + mobile, both themes on desktop.
for (const theme of ["dark", "light"]) {
  for (const vp of ["desktop", "mobile"]) {
    if (vp === "mobile" && theme === "light" && !only) continue;
    const name = `demo-${vp}-${theme}`;
    if (only && !name.includes(only) && only !== "demo") continue;
    const { ctx, page, errors } = await open(theme, vp);
    const demo = page.locator("#demo");
    await demo.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    const card = page.locator("#demo .card").first();
    await card.waitFor();
    await page.getByRole("button", { name: "Español" }).click();
    await page.getByRole("button", { name: "Play the simulated call" }).click();
    await page.waitForTimeout(8300);
    await page.getByRole("button", { name: "Pause the simulated call" }).click();
    await card.screenshot({ path: join(out, `${name}-research.png`) });
    await page.getByRole("button", { name: "Resume" }).click().catch(() => page.getByRole("button", { name: /Play/ }).click());
    await page.waitForTimeout(4200);
    await card.screenshot({ path: join(out, `${name}-answering.png`) });
    await page.getByRole("button", { name: "Skip to the end" }).click();
    await page.waitForTimeout(600);
    await card.screenshot({ path: join(out, `${name}-finished.png`) });
    await page.getByRole("tab", { name: "Answer" }).click();
    await page.getByRole("button", { name: "Source 2" }).first().click();
    await page.waitForTimeout(600);
    await card.screenshot({ path: join(out, `${name}-citation.png`) });
    if (vp === "desktop") {
      await page.getByRole("switch").click();
      await page.waitForTimeout(2200);
      await card.screenshot({ path: join(out, `${name}-local.png`) });
    }
    if (errors.length) console.log(`[${name}] errors:`, errors.filter((e) => !e.includes("localhost:8000")));
    await ctx.close();
  }
}

await browser.close();
console.log("screenshots written to", out);

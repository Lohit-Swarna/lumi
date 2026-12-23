// Takes review screenshots of the built site with playwright-core and a local Chromium.
//   npm run build && npm run preview &   # serves dist on http://localhost:4173
//   node scripts/screenshots.mjs [baseUrl]
// The base URL may be a sub-path (for a build made with `vite build --base ./`).
// Env: CHROMIUM_PATH (default /opt/chromium/chromium), ONLY (substring filter). Output: screenshots/*.png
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
const only = process.env.ONLY;
const want = (name) => !only || name.includes(only);
let problems = 0;

async function open(theme, vp, opts = {}) {
  const ctx = await browser.newContext({
    viewport: VIEWPORTS[vp],
    deviceScaleFactor: vp === "mobile" ? 2 : 1,
    colorScheme: theme,
    reducedMotion: opts.reducedMotion ?? "no-preference",
    userAgent: opts.userAgent ?? (vp === "mobile" ? IPHONE_UA : MAC_UA),
  });
  await ctx.addInitScript((t) => localStorage.setItem("mm-theme", t), theme);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("requestfailed", (r) => errors.push(`failed request: ${r.url()}`));
  page.on("response", (r) => r.status() >= 400 && errors.push(`HTTP ${r.status()}: ${r.url()}`));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["localhost", "127.0.0.1"].includes(u.hostname) && u.protocol !== "data:") errors.push(`external request: ${r.url()}`);
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, errors };
}

function report(name, errors) {
  if (errors.length) {
    problems += errors.length;
    console.log(`[${name}] errors:`, errors);
  }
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

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Full pages and the hero at the "asking" moment.
for (const theme of ["dark", "light"]) {
  for (const vp of ["desktop", "mobile"]) {
    const name = `${vp}-${theme}`;
    if (!want(name) && only !== "pages") continue;
    const { ctx, page, errors } = await open(theme, vp, { userAgent: vp === "desktop" ? MAC_UA : undefined });
    await page.waitForTimeout(4200); // the hero loop: Lumi asks "Hey, can I join in?"
    await page.screenshot({ path: join(out, `${name}-hero.png`) });
    await revealAll(page);
    await page.screenshot({ path: join(out, `${name}-full.png`), fullPage: true });
    // overflow check: nothing may be wider than the viewport
    const overflow = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      return [...document.querySelectorAll("body *")]
        .filter((el) => el.getBoundingClientRect().right > w + 1 && getComputedStyle(el).position !== "fixed")
        .filter((el) => !el.closest(".overflow-x-auto, .overflow-hidden"))
        .slice(0, 5)
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 60)}`);
    });
    if (overflow.length) {
      problems++;
      console.log(`[${name}] horizontal overflow:`, overflow);
    }
    report(name, errors);
    await ctx.close();
  }
}

// Hero with reduced motion (the still frame).
if (want("reduced")) {
  const { ctx, page, errors } = await open("dark", "desktop", { reducedMotion: "reduce", userAgent: MAC_UA });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, "desktop-dark-hero-reduced-motion.png") });
  report("reduced", errors);
  await ctx.close();
}

// Permission levels: each card selected, desktop dark; two on light and mobile.
for (const theme of ["dark", "light"]) {
  for (const vp of ["desktop", "mobile"]) {
    const name = `permissions-${vp}-${theme}`;
    if (!want(name) && only !== "permissions") continue;
    const { ctx, page, errors } = await open(theme, vp);
    await revealAll(page);
    await page.addStyleTag({ content: "header { visibility: hidden !important; }" });
    const section = page.locator("#permissions");
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    const levels = vp === "desktop" && theme === "dark" ? ["ask", "auto", "calendar", "quiet", "never"] : ["ask", "quiet"];
    for (const level of levels) {
      await page.locator(`[data-level="${level}"]`).click();
      await page.waitForTimeout(700);
      await section.screenshot({ path: join(out, `${name}-${level}.png`) });
    }
    if (vp === "desktop" && theme === "dark") {
      await page.locator('[data-level="ask"]').click();
      await page.waitForTimeout(500);
      await page.locator("#permissions").getByRole("button", { name: "Join", exact: true }).click();
      await page.waitForTimeout(700);
      await section.screenshot({ path: join(out, `${name}-ask-joined.png`) });
    }
    report(name, errors);
    await ctx.close();
  }
}

// Demo: asking, mid-play (looking it up, answering), finished. Desktop both themes, mobile dark.
for (const theme of ["dark", "light"]) {
  for (const vp of ["desktop", "mobile"]) {
    if (vp === "mobile" && theme === "light") continue;
    const name = `demo-${vp}-${theme}`;
    if (!want(name) && only !== "demo") continue;
    const { ctx, page, errors } = await open(theme, vp);
    const demo = page.locator("#demo");
    await demo.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    const card = page.locator("#demo .card").first();
    await card.waitFor();
    await page.getByRole("button", { name: "Español" }).click();
    await page.getByRole("button", { name: "Play the simulated call" }).click();
    await page.waitForTimeout(1400);
    await card.screenshot({ path: join(out, `${name}-1-asking.png`) });
    await page.locator("#demo").getByRole("button", { name: "Join", exact: true }).click();
    await page.waitForTimeout(10200);
    await page.getByRole("button", { name: "Pause the simulated call" }).click();
    await card.screenshot({ path: join(out, `${name}-2-looking-up.png`) });
    await page.getByRole("button", { name: /Resume|Play/ }).first().click();
    await page.waitForTimeout(4000);
    await page.getByRole("button", { name: "Pause the simulated call" }).click();
    await card.screenshot({ path: join(out, `${name}-3-answering.png`) });
    await page.getByRole("button", { name: "Skip to the end" }).click();
    await page.waitForTimeout(600);
    await card.screenshot({ path: join(out, `${name}-4-notes.png`) });
    await page.getByRole("tab", { name: "Answer" }).click();
    await page.getByRole("button", { name: "Source 2" }).first().click();
    await page.waitForTimeout(600);
    await card.screenshot({ path: join(out, `${name}-5-sources.png`) });
    report(name, errors);
    await ctx.close();
  }
}

await browser.close();
console.log(problems ? `${problems} problem(s) found` : "no problems found", "- screenshots written to", out);

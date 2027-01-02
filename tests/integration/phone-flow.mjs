/**
 * Phone reading end to end against a REAL engine: turn it on, pair a phone-sized browser by the QR link,
 * read the list, search, open a meeting, check that nothing readable crosses the network, remove the
 * phone, and turn it off. Saves phone-size screenshots.
 *
 *   python -m tests.tools.phone_demo_data /tmp/lumi-phone-demo          # in services/api: sample meetings
 *   MA_DATA_DIR=/tmp/lumi-phone-demo MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake \
 *     MA_PHONE_ALLOW_SERVER=1 MA_FRONTEND_DIST=../../apps/dashboard/dist uvicorn app.main:app --port 8000
 *   node tests/integration/phone-flow.mjs [http://127.0.0.1:8000] [out-dir]
 *
 * CHROMIUM points at a Chromium or Chrome executable (default /opt/chromium/chromium).
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(new URL("../../apps/dashboard/package.json", import.meta.url));
const { chromium } = require("playwright-core");
const BASE = process.argv[2] ?? "http://127.0.0.1:8000";
const OUT = process.argv[3] ?? "/tmp/lumi-phone-shots";
mkdirSync(OUT, { recursive: true });

const problems = [];
const check = (ok, what) => {
  if (!ok) problems.push(what);
};
const api = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
};

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? "/opt/chromium/chromium",
  args: ["--no-sandbox", ...(process.env.CHROMIUM_ARGS ? process.env.CHROMIUM_ARGS.split(" ") : [])],
});
const phone = (colorScheme) =>
  browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });

try {
  // 1. Off by default; turn it on and show a code in Settings.
  let s = await api("GET", "/api/phone");
  check(s.enabled === false, "phone reading should start off");
  s = await api("PUT", "/api/phone", { enabled: true });
  check(s.running && s.urls.length > 0, `phone reading should be running with an address: ${JSON.stringify(s)}`);

  const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark" })).newPage();
  await desk.goto(BASE + "/settings#phone", { waitUntil: "networkidle" });
  await desk.getByRole("button", { name: /Pair a phone/ }).click();
  await desk.getByText("Scan this with your phone's camera").waitFor();
  await desk.locator("#phone").scrollIntoViewIfNeeded();
  await desk.locator("#phone").screenshot({ path: join(OUT, "settings-phone-code.png") });

  // The link the QR code holds (the same call the Settings button makes).
  const { url } = await api("POST", "/api/phone/pairings");
  check(/#p=[\w-]+\.[\w-]{43}$/.test(url), `pairing link looks wrong: ${url}`);

  // 2. The phone: pair, then read. Record every request and answer body.
  const ctx = await phone("dark");
  const page = await ctx.newPage();
  const wire = [];
  page.on("request", (r) => r.url().includes("/api/") && wire.push(r.postData() ?? ""));
  page.on("response", async (r) => {
    if (r.url().includes("/api/")) wire.push(await r.text().catch(() => ""));
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(url, { waitUntil: "networkidle" });
  await page.getByText("Q1 launch plan").first().waitFor();
  check(!(await page.evaluate(() => location.hash)).includes("p="), "the one-time code should leave the address bar");
  await page.screenshot({ path: join(OUT, "phone-meetings-dark.png") });

  await page.getByRole("searchbox", { name: "Search your meetings" }).fill("signing");
  await page.getByText("Transcript").first().waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, "phone-search-dark.png") });
  await page.getByRole("searchbox", { name: "Search your meetings" }).fill("");
  await page.getByLabel("Search results").waitFor({ state: "detached" });

  await page.getByText("Q1 launch plan").first().click();
  await page.getByText("Minutes written by Lumi").waitFor();
  await page.screenshot({ path: join(OUT, "phone-summary-dark.png") });
  await page.screenshot({ path: join(OUT, "phone-summary-full-dark.png"), fullPage: true });

  await page.getByRole("button", { name: /^Actions/ }).click();
  await page.getByText("Finish Windows code signing with SignPath").waitFor();
  await page.screenshot({ path: join(OUT, "phone-actions-dark.png") });

  await page.getByRole("button", { name: /^Transcript/ }).click();
  await page.getByText("I'll finish the signing work this week.").waitFor();
  await page.screenshot({ path: join(OUT, "phone-transcript-dark.png") });

  await page.getByRole("button", { name: /^Docs/ }).click();
  await page.getByText("Launch checklist").waitFor();
  await page.screenshot({ path: join(OUT, "phone-docs-dark.png") });

  // Nothing readable on the wire: titles, names and transcript text are all sealed.
  const plain = wire.join("\n");
  for (const word of ["Q1 launch plan", "Priya", "signing", "SignPath", "Android phone", "\"op\""]) check(!plain.includes(word), `"${word}" crossed the network unencrypted`);
  check(errors.length === 0, `page errors: ${errors.join("; ")}`);

  // 3. Light theme.
  const light = await (await phone("light")).newPage();
  await light.goto(url.split("#")[0], { waitUntil: "networkidle" });
  await light.screenshot({ path: join(OUT, "phone-welcome-light.png") });
  const lightCtx = light.context();
  const stored = await page.evaluate(() => localStorage.getItem("lumi.phone"));
  await lightCtx.addInitScript((v) => localStorage.setItem("lumi.phone", v), stored);
  await light.goto(url.split("#")[0] + "#/", { waitUntil: "networkidle" });
  await light.getByText("Q1 launch plan").first().waitFor();
  await light.screenshot({ path: join(OUT, "phone-meetings-light.png") });

  // 4. Remove the phone on the computer: the phone shows it was removed.
  s = await api("GET", "/api/phone");
  check(s.devices.length === 1 && s.devices[0].name === "Android phone · Chrome", `one paired phone expected: ${JSON.stringify(s.devices)}`);
  await desk.reload({ waitUntil: "networkidle" });
  await desk.locator("#phone").scrollIntoViewIfNeeded();
  await desk.locator("#phone").screenshot({ path: join(OUT, "settings-phone-paired.png") });
  await api("DELETE", `/api/phone/devices/${s.devices[0].id}`);
  await page.goto(url.split("#")[0] + "#/", { waitUntil: "networkidle" });
  await page.getByText("This phone was removed").waitFor();
  await page.screenshot({ path: join(OUT, "phone-removed-dark.png") });

  // 5. The code works once.
  const again = await (await phone("dark")).newPage();
  await again.goto(url);
  await again.getByText("That code has expired").waitFor();

  // 6. Off again: nothing listens for phones.
  await api("PUT", "/api/phone", { enabled: false });
  const gone = await fetch(url.split("#")[0]).then(() => false, () => true);
  check(gone, "the phone page should stop answering when phone reading is off");
} catch (e) {
  problems.push(String(e?.stack ?? e));
} finally {
  await browser.close();
}
console.log(problems.length ? "FAIL\n" + problems.join("\n") : `PASS phone flow (screenshots in ${OUT})`);
process.exit(problems.length ? 1 : 0);

/**
 * Opens every dashboard page served by a REAL backend and fails on page errors or "not available" states.
 * Usage: node tests/integration/dashboard-pages.mjs [http://127.0.0.1:8000] [meetingId]
 */
import { createRequire } from "node:module";
const require = createRequire(new URL("../../apps/dashboard/package.json", import.meta.url));
const { chromium } = require("playwright-core");
const BASE = process.argv[2] ?? "http://127.0.0.1:8000";
const ID = process.argv[3];
const b = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/chromium/chromium", args: ["--no-sandbox"] });
const page = await (await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" })).newPage();
const problems = [];
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon|WebSocket/.test(m.text())) problems.push("console: " + m.text()); });
const pages = ["/", "/meetings", "/searches", "/sources", "/activity", "/settings", "/health", "/playground"];
if (ID) pages.push(`/meetings/${ID}`, `/transcripts/${ID}`, `/summaries/${ID}`);
for (const p of pages) {
  await page.goto(BASE + p, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const text = await page.evaluate(() => document.body.innerText);
  if (/not available on this server|Needs a newer server|Read-only/i.test(text)) problems.push(`${p}: shows a not-available state`);
  if (text.trim().length < 50) problems.push(`${p}: page looks empty`);
  await page.screenshot({ path: `/tmp/mm-int/page${p.replaceAll("/", "_") || "_home"}.png` });
}
await b.close();
console.log(problems.length ? "FAIL\n" + problems.join("\n") : `PASS ${pages.length} pages`);
process.exit(problems.length ? 1 : 0);

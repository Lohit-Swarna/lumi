/**
 * Smoke test against a running backend (no demo data): opens every page, checks the degraded states of
 * endpoints an older backend lacks, then drives the test-room simulator and waits for the chat line to
 * arrive over the WebSocket. Usage: node scripts/smoke-real-backend.mjs <liveMockMeetingId> [dashboardUrl]
 * Prints a JSON array of problems (empty when everything passed) and saves screenshots/real-backend-*.png.
 */
import { chromium } from "playwright-core";
const ID = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:5173";
const b = await chromium.launch({ executablePath: "/opt/chromium/chromium", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
await ctx.addInitScript(() => { sessionStorage.removeItem("meetmind.demo"); localStorage.setItem("meetmind.theme", "dark"); });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
for (const [name, path, wait] of [["overview", "/", "Recent answers"], ["meetings", "/meetings", "Meetings"], ["searches", "/searches", "not available"], ["sources", "/sources", "not available"], ["activity", "/activity", "not available"], ["settings", "/settings", "Read-only"], ["health", "/health", "Language model"], ["transcript", `/transcripts/${ID}`, "Talk time"], ["summaries", `/summaries/${ID}`, "Summaries"]]) {
  await page.goto(BASE + path);
  await page.getByText(wait).first().waitFor({ timeout: 10000 }).catch(() => errors.push(`${name}: '${wait}' not found`));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `screenshots/real-backend-${name}.png` });
}
await page.goto(`http://localhost:5198/meetings/${ID}`);
await page.getByText("Test room").first().waitFor();
await page.getByText("Live updates").first().waitFor({ timeout: 10000 }).catch(() => errors.push("ws not connected"));
await page.getByLabel("Chat message from Alex").fill("@Nova who invented Linux?");
await page.getByRole("button", { name: "Chat" }).click();
await page.getByText("who invented Linux").first().waitFor({ timeout: 20000 }).catch(() => errors.push("chat line did not arrive live"));
await page.waitForTimeout(6000);
await page.screenshot({ path: `screenshots/real-backend-live.png` });
console.log(JSON.stringify(errors, null, 1));
await b.close();

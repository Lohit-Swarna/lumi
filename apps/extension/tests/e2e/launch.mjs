import { chromium } from "playwright-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CHROMIUM = process.env.CHROMIUM || "/opt/chromium/chromium";

/** Launch Chromium with the unpacked extension and return { context, sw, extensionId }. */
export async function launchWithExtension(dist, { headless = true, extraArgs = [] } = {}) {
  const userDataDir = mkdtempSync(join(tmpdir(), "meetmind-e2e-"));
  const launching = chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROMIUM,
    headless,
    args: [
      "--no-sandbox",
      ...(headless ? ["--headless=new"] : []),
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
      ...extraArgs,
    ],
    ignoreDefaultArgs: ["--disable-extensions", "--headless"],
    viewport: { width: 1280, height: 800 },
    timeout: 20000,
  });
  // chrome-headless-shell may never finish a persistent launch with extensions: bound the wait
  const context = await Promise.race([
    launching,
    new Promise((_, rej) => setTimeout(() => rej(new Error("browser launch timed out")), 25000)),
  ]);
  let sw = context.serviceWorkers()[0];
  if (!sw) {
    try {
      sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
    } catch (e) {
      await Promise.race([context.close(), new Promise((r) => setTimeout(r, 5000))]);
      throw e;
    }
  }
  const extensionId = new URL(sw.url()).host;
  return { context, sw, extensionId };
}

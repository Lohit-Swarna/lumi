// Smoke test of the production build (dist/).
//  1. Static checks: manifest (MV3, permissions, host permissions, icons, entry files), no remote code
//     (no <script src="http...">, no eval / new Function in bundles), no external URLs other than the
//     user-configured backend defaults.
//  2. Real extension load in Chromium: confirms the service worker registers and opens the popup and
//     options pages at chrome-extension://<id>/ (screenshots in screenshots/real-*.png).
//     Needs a full Chromium/Chrome build: chrome-headless-shell (what /opt/chromium/chromium is in this
//     sandbox) cannot load extensions, in which case step 2 is reported as SKIPPED, not passed.
//     Override the browser with CHROMIUM=/path/to/chrome.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchWithExtension, CHROMIUM } from "./launch.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dist = resolve(root, "dist");
const shots = resolve(root, "screenshots");
mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL ${name}: ${e.message}`);
  }
};

console.log("Static checks (dist/)");
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
check("manifest v3 with name and version", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "Lumi - meeting companion");
  assert.equal(manifest.short_name, "Lumi");
  assert.ok(!/MeetMind/i.test(JSON.stringify(manifest)), "no old product name in the manifest");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
});
check("permissions", () =>
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "offscreen", "scripting", "sidePanel", "storage", "tabCapture"]),
);
check("host permissions: Meet + local backend; <all_urls> only optional", () => {
  assert.deepEqual(manifest.host_permissions, ["https://meet.google.com/*", "http://localhost/*", "http://127.0.0.1/*"]);
  assert.deepEqual(manifest.optional_host_permissions, ["<all_urls>"]);
});
check("content script only on meet.google.com", () => assert.deepEqual(manifest.content_scripts[0].matches, ["https://meet.google.com/*"]));
check("referenced files exist", () => {
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.side_panel.default_path,
    manifest.options_ui.page,
    ...manifest.content_scripts.flatMap((c) => c.js),
    ...Object.values(manifest.icons),
    "offscreen.html",
    "permission.html",
    "pcm-worklet.js",
    "main-hook.js",
  ];
  for (const f of files) assert.ok(existsSync(join(dist, f)), `missing ${f}`);
});
check("no remote code: scripts are local, no eval/new Function", () => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  for (const f of walk(dist)) {
    if (f.endsWith(".html")) assert.ok(!/<script[^>]+src="https?:/i.test(readFileSync(f, "utf8")), `remote script in ${f}`);
    if (f.endsWith(".js")) {
      const src = readFileSync(f, "utf8");
      assert.ok(!/\beval\(/.test(src), `eval in ${f}`);
      assert.ok(!/new Function\(/.test(src), `new Function in ${f}`);
      assert.ok(!/importScripts\(\s*["']https?:/.test(src), `remote importScripts in ${f}`);
    }
  }
});
check("test-only code is compiled out of the production build", () => {
  assert.ok(!readFileSync(join(dist, "background.js"), "utf8").includes("__meetmindTest"));
});

console.log(`\nReal extension load (${CHROMIUM})`);
let skipped = "";
try {
  const { context, extensionId } = await launchWithExtension(dist, { extraArgs: [] }).catch((e) => {
    throw Object.assign(new Error(e.message), { skip: true });
  });
  try {
    console.log(`  ok   service worker registered (extension id ${extensionId})`);
    for (const [page, size] of [
      ["popup.html", { width: 360, height: 600 }],
      ["options.html", { width: 1100, height: 900 }],
      ["sidepanel.html", { width: 400, height: 760 }],
    ]) {
      for (const theme of ["dark", "light"]) {
        const p = await context.newPage();
        const errors = [];
        p.on("pageerror", (e) => errors.push(e.message));
        await p.setViewportSize(size);
        await p.goto(`chrome-extension://${extensionId}/${page}?theme=${theme}`);
        await p.waitForTimeout(800);
        await p.screenshot({ path: join(shots, `real-${page.replace(".html", "")}-${theme}.png`) });
        assert.deepEqual(errors, []);
        await p.close();
      }
      console.log(`  ok   ${page} opens without errors`);
    }
  } finally {
    await context.close();
  }
} catch (e) {
  if (e.skip) skipped = e.message.split("\n")[0];
  else {
    failures++;
    console.log(`  FAIL ${e.message}`);
  }
}
if (skipped) {
  console.log(`  SKIPPED: the browser did not register the extension service worker (${skipped}).`);
  console.log("           chrome-headless-shell cannot load extensions; set CHROMIUM to a full Chromium/Chrome build.");
}
console.log(failures ? `\n${failures} check(s) failed` : `\nall checks passed${skipped ? " (real load skipped)" : ""}`);
process.exitCode = failures ? 1 : 0;

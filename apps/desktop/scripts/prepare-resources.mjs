#!/usr/bin/env node
// Copy the dashboard build (apps/dashboard/dist) into the Tauri resources, where the backend
// sidecar serves it from (MA_FRONTEND_DIST=<resources>/dashboard).
//
//   node scripts/prepare-resources.mjs            copy an existing apps/dashboard/dist
//   node scripts/prepare-resources.mjs --build    run `npm ci && npm run build` in apps/dashboard first
//
// MEETMIND_DASHBOARD_DIST=/path/to/dist overrides the source folder.
// MEETMIND_ALLOW_NO_DASHBOARD=1 writes a placeholder page instead of failing (API-only builds).
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, "..");
const dashboard = resolve(desktop, "..", "dashboard");
const src = process.env.MEETMIND_DASHBOARD_DIST ? resolve(process.env.MEETMIND_DASHBOARD_DIST) : join(dashboard, "dist");
const dest = join(desktop, "src-tauri", "resources", "dashboard");

if (process.argv.includes("--build")) {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  execSync(`${npm} ci`, { cwd: dashboard, stdio: "inherit" });
  execSync(`${npm} run build`, { cwd: dashboard, stdio: "inherit" });
}

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });

if (existsSync(join(src, "index.html"))) {
  cpSync(src, dest, { recursive: true });
  console.log(`dashboard: copied ${readdirSync(dest).length} entries from ${src} to ${dest}`);
} else if (process.env.MEETMIND_ALLOW_NO_DASHBOARD === "1") {
  writeFileSync(
    join(dest, "index.html"),
    '<!doctype html><meta charset="utf-8"><title>MeetMind AI</title>' +
      '<body style="background:#0b0b0e;color:#f3f0ea;font-family:system-ui;padding:48px">' +
      "<h1>MeetMind AI</h1><p>This build does not include the dashboard. The API is available under /api.</p></body>",
  );
  console.warn(`dashboard: ${src} has no index.html; wrote a placeholder (MEETMIND_ALLOW_NO_DASHBOARD=1)`);
} else {
  console.error(
    `dashboard: ${src}/index.html not found.\n` +
      "Build it first (cd apps/dashboard && npm ci && npm run build), run with --build,\n" +
      "or set MEETMIND_ALLOW_NO_DASHBOARD=1 for an API-only build.",
  );
  process.exit(1);
}

// The sidecar must exist for `tauri build` (externalBin). Warn early with the fix.
const binaries = join(desktop, "src-tauri", "binaries");
const hasSidecar = existsSync(binaries) && readdirSync(binaries).some((f) => f.startsWith("meetmind-api-"));
if (!hasSidecar) {
  console.warn("sidecar: no src-tauri/binaries/meetmind-api-<target> yet; run scripts/build-sidecar.sh (or .ps1) first");
}

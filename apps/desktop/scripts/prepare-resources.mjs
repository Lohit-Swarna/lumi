#!/usr/bin/env node
// Copy what the app bundles as resources into src-tauri/resources (run by `tauri build` before
// bundling, see tauri.conf.json beforeBuildCommand):
//
//   resources/dashboard/  copy of apps/dashboard/dist (the engine serves it: MA_FRONTEND_DIST)
//   resources/llama/      llama-server's shared libraries (binaries/llama-libs-<target>/, from
//                         scripts/fetch-llama-server.*); the app passes MA_LLAMA_LIB_DIR
//   resources/piper/      Piper text-to-speech (binaries/piper-<target>/, from scripts/fetch-piper.*)
//
//   node scripts/prepare-resources.mjs            copy an existing apps/dashboard/dist
//   node scripts/prepare-resources.mjs --build    run `npm ci && npm run build` in apps/dashboard first
//
// LUMI_DASHBOARD_DIST=/path/to/dist overrides the dashboard folder.
// LUMI_ALLOW_NO_DASHBOARD=1 writes a placeholder page instead of failing (API-only builds).
// The target triple comes from TAURI_ENV_TARGET_TRIPLE (set by the Tauri CLI) or `rustc -vV`.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, lstatSync, realpathSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, "..");
const tauri = join(desktop, "src-tauri");
const dashboard = resolve(desktop, "..", "dashboard");
const env = (k, legacy) => process.env[k] ?? (legacy ? process.env[legacy] : undefined);
const src = env("LUMI_DASHBOARD_DIST", "MEETMIND_DASHBOARD_DIST")
  ? resolve(env("LUMI_DASHBOARD_DIST", "MEETMIND_DASHBOARD_DIST"))
  : join(dashboard, "dist");
const dest = join(tauri, "resources", "dashboard");

function targetTriple() {
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  try {
    return /host: (\S+)/.exec(execSync("rustc -vV").toString())[1];
  } catch {
    return "";
  }
}
const target = targetTriple();

if (process.argv.includes("--build")) {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  execSync(`${npm} ci`, { cwd: dashboard, stdio: "inherit" });
  execSync(`${npm} run build`, { cwd: dashboard, stdio: "inherit" });
}

// ---------------------------------------------------------------------------- dashboard
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
if (existsSync(join(src, "index.html"))) {
  cpSync(src, dest, { recursive: true });
  console.log(`dashboard: copied ${readdirSync(dest).length} entries from ${src}`);
} else if (env("LUMI_ALLOW_NO_DASHBOARD", "MEETMIND_ALLOW_NO_DASHBOARD") === "1") {
  writeFileSync(
    join(dest, "index.html"),
    '<!doctype html><meta charset="utf-8"><title>Lumi</title>' +
      '<body style="background:#0b0b0e;color:#f3f0ea;font-family:system-ui;padding:48px">' +
      "<h1>Lumi</h1><p>This build does not include the dashboard.</p></body>",
  );
  console.warn(`dashboard: ${src} has no index.html; wrote a placeholder (LUMI_ALLOW_NO_DASHBOARD=1)`);
} else {
  console.error(
    `dashboard: ${src}/index.html not found.\n` +
      "Build it first (cd apps/dashboard && npm ci && npm run build), run with --build,\n" +
      "or set LUMI_ALLOW_NO_DASHBOARD=1.",
  );
  process.exit(1);
}

// ------------------------------------------------------------------ llama libs and piper
/** Copy a folder, turning symlinks into files (bundlers do not keep links). */
function copyDeref(from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    const real = lstatSync(p).isSymbolicLink() ? realpathSync(p) : p;
    if (lstatSync(real).isDirectory()) copyDeref(real, join(to, name));
    else cpSync(real, join(to, name));
  }
}

function bundleDir(kind, folder, readme) {
  const out = join(tauri, "resources", kind);
  rmSync(out, { recursive: true, force: true });
  const from = join(tauri, "binaries", `${folder}-${target}`);
  if (target && existsSync(from)) {
    copyDeref(from, out);
    console.log(`${kind}: copied ${readdirSync(out).length} entries from ${from}`);
  } else {
    // the bundle config lists the folder, so it must exist
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "README.txt"), readme);
    console.warn(`${kind}: ${from} not found; bundling an empty folder`);
  }
}
bundleDir("llama", "llama-libs", "llama-server's libraries were not fetched for this build (scripts/fetch-llama-server.sh).\n");
bundleDir("piper", "piper", "Piper was not fetched for this build (scripts/fetch-piper.sh); Lumi falls back to espeak-ng if installed.\n");

// The sidecars must exist for `tauri build` (externalBin). Warn early with the fix.
const binaries = join(tauri, "binaries");
const has = (prefix) => existsSync(binaries) && readdirSync(binaries).some((f) => f.startsWith(prefix));
if (!has("lumi-api-")) console.warn("sidecar: no src-tauri/binaries/lumi-api-<target> yet; run scripts/build-sidecar.sh (or .ps1)");
if (!has("llama-server-")) console.warn("sidecar: no src-tauri/binaries/llama-server-<target> yet; run scripts/fetch-llama-server.sh (or .ps1)");

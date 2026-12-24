#!/usr/bin/env node
// Set the desktop app's version everywhere it is written (CI, from a release tag):
// src-tauri/tauri.conf.json, src-tauri/Cargo.toml ([package] version) and package.json.
// Usage: node scripts/set-version.mjs 1.2.3
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2] ?? "";
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`not a version: "${version}" (expected 1.2.3 or 1.2.3-beta.1)`);
  process.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const conf = resolve(root, "src-tauri/tauri.conf.json");
const j = JSON.parse(readFileSync(conf, "utf8"));
j.version = version;
writeFileSync(conf, JSON.stringify(j, null, 2) + "\n");

const cargo = resolve(root, "src-tauri/Cargo.toml");
let toml = readFileSync(cargo, "utf8");
// only the first `version = ` line, which is the [package] one
toml = toml.replace(/^version = "[^"]*"$/m, `version = "${version}"`);
writeFileSync(cargo, toml);

const pkgPath = resolve(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.version = version;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
console.log(`Lumi desktop version ${version}`);

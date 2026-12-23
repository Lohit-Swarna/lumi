// Zips dist/ into meetmind-extension.zip (for "Load unpacked" alternatives or store upload).
import { zipSync } from "fflate";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
const files = {};
function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files[relative(dist, p).split("\\").join("/")] = [readFileSync(p), { mtime: new Date("2026-01-01T00:00:00Z") }];
  }
}
walk(dist);
const zip = zipSync(files, { level: 9 });
writeFileSync(resolve(root, "meetmind-extension.zip"), zip);
console.log(`meetmind-extension.zip: ${Object.keys(files).length} files, ${(zip.length / 1024).toFixed(0)} KB`);

// Zips dist/ into meetmind-extension.zip for the Chrome Web Store upload (without the manifest "key").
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
    else {
      const name = relative(dist, p).split("\\").join("/");
      let data = readFileSync(p);
      // The Chrome Web Store does not accept a "key" in an uploaded manifest (it assigns its own ID); the key
      // only gives unpacked and side-loaded copies the stable ID the desktop app allows (EXTENSION_ID).
      if (name === "manifest.json") {
        const m = JSON.parse(data.toString("utf8"));
        delete m.key;
        data = Buffer.from(JSON.stringify(m, null, 2) + "\n");
      }
      files[name] = [data, { mtime: new Date("2026-01-01T00:00:00Z") }];
    }
  }
}
walk(dist);
const zip = zipSync(files, { level: 9 });
writeFileSync(resolve(root, "meetmind-extension.zip"), zip);
console.log(`meetmind-extension.zip: ${Object.keys(files).length} files, ${(zip.length / 1024).toFixed(0)} KB`);

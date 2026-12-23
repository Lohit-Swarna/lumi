// Builds the unpacked extension into dist/ (or dist-test/ with --test).
//  1. Extension pages (popup, side panel, options, offscreen, permission) + the module service worker.
//  2. Self-contained IIFE bundles: content script, MAIN-world hook, AudioWorklet processor
//     (content scripts and worklets cannot import shared chunks).
//  3. manifest.json (version from package.json; the test build also matches http://127.0.0.1/* so the
//     content script runs on the local copy of the Meet mock page).
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = resolve(root, "src");
const test = process.argv.includes("--test");
const outDir = resolve(root, test ? "dist-test" : "dist");
const define = {
  __MEETMIND_TEST__: JSON.stringify(test),
  "process.env.NODE_ENV": JSON.stringify("production"),
};
const target = "chrome116";

await build({
  configFile: false,
  root: src,
  base: "./",
  publicDir: resolve(root, "public"),
  logLevel: "warn",
  plugins: [react(), tailwindcss()],
  define,
  build: {
    outDir,
    emptyOutDir: true,
    target,
    modulePreload: false, // the preload polyfill touches `document`, which the service worker lacks
    sourcemap: false,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: {
        popup: resolve(src, "popup.html"),
        sidepanel: resolve(src, "sidepanel.html"),
        options: resolve(src, "options.html"),
        offscreen: resolve(src, "offscreen.html"),
        permission: resolve(src, "permission.html"),
        background: resolve(src, "background/index.ts"),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js"),
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});

const standalone = [
  ["content/index.ts", "content.js"],
  ["content/mainWorld.ts", "main-hook.js"],
  ["audio/pcm-worklet.ts", "pcm-worklet.js"],
];
for (const [entry, file] of standalone) {
  await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "warn",
    define,
    build: {
      outDir,
      emptyOutDir: false,
      target,
      sourcemap: false,
      lib: { entry: resolve(src, entry), formats: ["iife"], name: "MeetMind" + file.replace(/\W/g, "_"), fileName: () => file },
    },
  });
}

const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
manifest.version = pkg.version;
if (test) {
  manifest.name += " (test build)";
  manifest.content_scripts[0].matches.push("http://127.0.0.1/*");
}
writeFileSync(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

for (const f of ["background.js", "content.js", "main-hook.js", "pcm-worklet.js", "popup.html", "sidepanel.html", "options.html", "offscreen.html", "permission.html", "icons/icon-128.png"]) {
  if (!existsSync(resolve(outDir, f))) throw new Error(`build output missing: ${f}`);
}
console.log(`built ${test ? "test " : ""}extension -> ${outDir}`);

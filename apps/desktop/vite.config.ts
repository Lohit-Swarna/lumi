import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// The pages are small vanilla TypeScript pages bundled into the app (src-tauri/tauri.conf.json
// frontendDist = ../dist). Port 1420 is the Tauri dev convention.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // the shell imports packages/ui/tokens.css from the monorepo
    fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: ["es2021", "chrome105", "safari15"],
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    // three bundled pages: main window (status + settings), companion (the orb) and onboarding
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("index.html", import.meta.url)),
        companion: fileURLToPath(new URL("companion.html", import.meta.url)),
        onboarding: fileURLToPath(new URL("onboarding.html", import.meta.url)),
      },
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
} as never);

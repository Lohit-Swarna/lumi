import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// The shell is a tiny vanilla TypeScript page bundled into the app (src-tauri/tauri.conf.json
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
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
} as never);

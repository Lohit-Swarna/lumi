/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

// The dev server proxies the API. Override the target with MEETMIND_API=http://host:port.
const target = process.env.MEETMIND_API ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target, ws: true, changeOrigin: true },
      "/mock": { target, changeOrigin: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      // phone.html is the read-only phone page the engine serves to paired phones (docs/architecture/phone.md).
      input: { main: resolve(__dirname, "index.html"), phone: resolve(__dirname, "phone.html") },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});

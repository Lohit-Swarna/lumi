/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Content Security Policy for the production build only (the dev server needs inline scripts for
 * hot reload). The only outside requests: GitHub's public API (is a release out?), the accounts project
 * (sign-in, only when site-config.json is filled in) and the two sign-in providers' profile pictures.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://avatars.githubusercontent.com https://*.googleusercontent.com",
  "font-src 'self'",
  "connect-src 'self' https://api.github.com https://*.supabase.co",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function cspPlugin(): Plugin {
  return {
    name: "lumi-csp",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler: () => [
        { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" },
      ],
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspPlugin()],
  server: {
    // the shared design system lives in ../../packages/ui
    fs: { allow: ["../.."] },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    target: "es2022",
    // keep fonts as files: the CSP does not allow data: fonts
    assetsInlineLimit: 0,
    // six pages, one app: each page's HTML says which page it is
    rollupOptions: {
      input: {
        main: "index.html",
        "use-cases": "use-cases/index.html",
        privacy: "privacy/index.html",
        download: "download/index.html",
        "code-signing": "code-signing/index.html",
        help: "help/index.html",
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});

/** v4: real downloads from the newest release, picked for the visitor's system, and the product copy. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleNames, CHROME_STORE_URL, DOWNLOAD_URLS, GITHUB_OWNER, RELEASE_ASSETS } from "../config";
import { primaryDownload } from "../lib/os";
import { Downloads, REQUIREMENTS } from "./Downloads";
import { FAQ } from "./FAQ";
import { FEATURES } from "./Features";
import { Hero } from "./Hero";

beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  class IO {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= IO;
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= IO;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function asSystem(userAgent: string, platform: string) {
  vi.stubGlobal("navigator", { ...navigator, userAgent, platform, maxTouchPoints: 0, userAgentData: undefined });
}

const LATEST = `https://github.com/${GITHUB_OWNER}/lumi/releases/latest/download/`;

describe("download links", () => {
  it("point at the newest release's stable file names", () => {
    expect(RELEASE_ASSETS).toEqual({
      macArm: "Lumi-mac-arm64.dmg",
      macIntel: "Lumi-mac-x64.dmg",
      windows: "Lumi-windows-x64-setup.exe",
      linuxDeb: "Lumi-linux-x64.deb",
      linuxAppImage: "Lumi-linux-x64.AppImage",
    });
    for (const k of Object.keys(RELEASE_ASSETS) as (keyof typeof RELEASE_ASSETS)[]) expect(DOWNLOAD_URLS[k]).toBe(LATEST + RELEASE_ASSETS[k]);
    expect(DOWNLOAD_URLS.chrome).toBe(CHROME_STORE_URL);
    // the app build's own names, which the release copies to the stable ones
    expect(bundleNames("4.0.0")).toEqual({
      macArm: "Lumi_4.0.0_aarch64.dmg",
      macIntel: "Lumi_4.0.0_x64.dmg",
      windows: "Lumi_4.0.0_x64-setup.exe",
      linuxDeb: "Lumi_4.0.0_amd64.deb",
      linuxAppImage: "Lumi_4.0.0_amd64.AppImage",
    });
  });

  it("the primary button downloads straight away for every desktop system", () => {
    expect(primaryDownload("mac", DOWNLOAD_URLS)).toEqual({ label: "Download for macOS", href: DOWNLOAD_URLS.macArm, ready: true });
    expect(primaryDownload("windows", DOWNLOAD_URLS).href).toBe(DOWNLOAD_URLS.windows);
    expect(primaryDownload("linux", DOWNLOAD_URLS).href).toBe(DOWNLOAD_URLS.linuxAppImage);
    expect(primaryDownload("mobile", DOWNLOAD_URLS).href).toBe("#download");
  });

  for (const [name, ua, platform, label, key] of [
    ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "Win32", "Download for Windows", "windows"],
    ["a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15", "MacIntel", "Download for macOS", "macArm"],
    ["Linux", "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Linux x86_64", "Download for Linux", "linuxAppImage"],
  ] as const) {
    it(`detects ${name} in the download section and the hero`, async () => {
      asSystem(ua, platform);
      await act(async () => {
        render(<Downloads />);
      });
      const primary = screen.getAllByRole("link", { name: label })[0]!;
      expect(primary.getAttribute("href")).toBe(DOWNLOAD_URLS[key]);
      cleanup();
      await act(async () => {
        render(<Hero />);
      });
      expect(screen.getAllByRole("link", { name: label })[0]!.getAttribute("href")).toBe(DOWNLOAD_URLS[key]);
    });
  }

  it("lists every platform with its installer, the extension as coming soon, and plain requirements", async () => {
    await act(async () => {
      render(<Downloads />);
    });
    const hrefs = [...document.querySelectorAll("[data-platform] a")].map((a) => a.getAttribute("href"));
    for (const k of ["macArm", "macIntel", "windows", "linuxDeb", "linuxAppImage"] as const) expect(hrefs).toContain(DOWNLOAD_URLS[k]);
    const chrome = document.querySelector('[data-platform="chrome"]') as HTMLElement;
    expect(within(chrome).getByText("Coming soon")).toBeTruthy();
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Mac, Windows and Linux/);
    expect(text).toMatch(/keeps itself up to date/);
    expect(REQUIREMENTS.map((r) => r.k)).toEqual(["Computer", "Memory", "Space", "Updates"]);
    expect(text).toMatch(/8 GB works, 16 GB is better/);
    expect(text).toMatch(/About 6 GB free/);
    expect(text).toMatch(/Lumi updates itself/);
    expect(text).toMatch(/Sign in with Google, GitHub, Microsoft or Claude/);
  });
});

describe("v4 copy", () => {
  it("the hero says how Lumi joins and how you sign in", async () => {
    await act(async () => {
      render(<Hero />);
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Sign in with Google, GitHub, Microsoft or Claude/);
    expect(text).toMatch(/Google Meet,\s+Microsoft Teams or Zoom as its own participant named Lumi/);
  });

  it("features cover the screen, memory, stop listening and the recap email", () => {
    const all = FEATURES.map((f) => `${f.title} ${typeof f.body === "string" ? f.body : ""}`).join("\n");
    expect(all).toMatch(/On Google Meet, Microsoft Teams and Zoom, Lumi joins under its own name, Lumi/);
    expect(all).toMatch(/what's on the screen/);
    expect(all).toMatch(/You can turn this off/);
    expect(all).toMatch(/Anyone in the call can say it/);
    expect(all).toMatch(/Gmail or Outlook/);
  });

  it("the FAQ answers sign-in, stopping Lumi, the screen, memory and the recap email", () => {
    render(<FAQ />);
    // one answer is open at a time
    let text = "";
    for (const q of ["Do I need an account?", "Can someone in the call make Lumi stop?", "Can Lumi see what's on the screen?", "Does Lumi remember earlier meetings?", "How do I send the recap to everyone?"]) {
      fireEvent.click(screen.getByRole("button", { name: q }));
      text += document.body.textContent ?? "";
    }
    expect(text).toMatch(/Google, GitHub, Microsoft or Claude account you already have/);
    expect(text).toMatch(/Anyone can say “Lumi, stop listening”/);
    expect(text).toMatch(/never the picture/);
    expect(text).toMatch(/You can turn this off in the settings/);
    expect(text).toMatch(/Lumi never sends mail for you/);
  });
});

/** The 2026 redesign: honest downloads, optional website sign-in, and the copy rules the owner set. */
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { GITHUB_URL, LATEST_RELEASE_API, RELEASE_ASSETS } from "./config";
import { readAccountConfig } from "./lib/account/config";
import { isReleaseFile, safeAvatar } from "./lib/account/AccountProvider";
import { readRelease, resetReleaseCache } from "./lib/release";
import { Footer } from "./components/Footer";
import { Downloads } from "./sections/Downloads";
import { FAQ } from "./sections/FAQ";
import { LEVELS } from "./sections/permissions";
import { GOOGLE_POLICY_URL, LAST_UPDATED, POLICY } from "./pages/privacyPolicy";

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
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= IO;
});

function mockFetch(release: unknown | null, siteConfig: unknown = { supabaseUrl: "", supabaseAnonKey: "" }) {
  const f = vi.fn(async (url: string) => {
    if (String(url) === LATEST_RELEASE_API) {
      return release ? new Response(JSON.stringify(release), { status: 200 }) : new Response("{}", { status: 404 });
    }
    if (String(url).includes("site-config.json")) return new Response(JSON.stringify(siteConfig), { status: 200 });
    return new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", f);
  return f;
}

beforeEach(() => resetReleaseCache());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const GH = "https://github.com/Lohit-Swarna/lumi/releases/download/v0.1.0/";
const RELEASE = {
  tag_name: "v0.1.0",
  html_url: "https://github.com/Lohit-Swarna/lumi/releases/tag/v0.1.0",
  draft: false,
  assets: Object.values(RELEASE_ASSETS).map((name) => ({ name, browser_download_url: GH + name })),
};

describe("release check", () => {
  it("offers nothing until a real release with Lumi's files is published", () => {
    expect(readRelease(null)).toEqual({ status: "none" });
    expect(readRelease({ ...RELEASE, draft: true })).toEqual({ status: "none" });
    expect(readRelease({ ...RELEASE, assets: [] })).toEqual({ status: "none" });
    expect(readRelease({ ...RELEASE, assets: [{ name: "other.zip", browser_download_url: GH + "other.zip" }] })).toEqual({ status: "none" });
  });

  it("maps the stable file names to download links, and only GitHub links", () => {
    const r = readRelease({
      ...RELEASE,
      assets: [...RELEASE.assets.slice(1), { name: RELEASE_ASSETS.macArm, browser_download_url: "https://evil.example/x.dmg" }],
    });
    expect(r.status).toBe("ready");
    if (r.status !== "ready") return;
    expect(r.version).toBe("0.1.0");
    expect(r.files.macArm).toBeUndefined();
    expect(r.files.windows).toBe(GH + "Lumi-windows-x64-setup.exe");
    expect(r.files.linuxAppImage).toBe(GH + "Lumi-linux-x64.AppImage");
  });

  it("points at the real repository", () => {
    expect(GITHUB_URL).toBe("https://github.com/Lohit-Swarna/lumi");
    expect(LATEST_RELEASE_API).toBe("https://api.github.com/repos/Lohit-Swarna/lumi/releases/latest");
  });
});

describe("downloads section", () => {
  it("says coming soon and links nowhere while there is no release", async () => {
    mockFetch(null);
    render(<Downloads />);
    await act(async () => {});
    expect(screen.getByText("The first release is almost here.")).toBeTruthy();
    const order = [...document.querySelectorAll("[data-platform]")].map((e) => e.getAttribute("data-platform"));
    expect(order.slice(0, 2)).toEqual(["windows", "mac"]);
    for (const id of ["mac", "windows", "linux"]) {
      const card = document.querySelector(`[data-platform="${id}"]`) as HTMLElement;
      expect(within(card).getByText("Coming soon")).toBeTruthy();
      expect(within(card).queryAllByRole("link")).toHaveLength(0);
    }
  });

  it("lights up every installer once a release is out", async () => {
    mockFetch(RELEASE);
    render(<Downloads />);
    await act(async () => {});
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    for (const name of Object.values(RELEASE_ASSETS)) expect(hrefs).toContain(GH + name);
    expect(screen.queryByText("The first release is almost here.")).toBeNull();
  });
});

describe("website sign-in", () => {
  it("accepts only an accounts-project address and a key", () => {
    expect(readAccountConfig({ supabaseUrl: "", supabaseAnonKey: "" })).toBeNull();
    expect(readAccountConfig({ supabaseUrl: "https://evil.example.com", supabaseAnonKey: "x".repeat(40) })).toBeNull();
    expect(readAccountConfig({ supabaseUrl: "https://abcdefghijklmnopqrst.supabase.co/", supabaseAnonKey: "short" })).toBeNull();
    expect(readAccountConfig({ supabaseUrl: "https://abcdefghijklmnopqrst.supabase.co/", supabaseAnonKey: "sb_publishable_" + "a".repeat(30) })).toEqual({
      url: "https://abcdefghijklmnopqrst.supabase.co",
      anonKey: "sb_publishable_" + "a".repeat(30),
    });
  });

  it("only shows profile pictures from Google and GitHub", () => {
    expect(safeAvatar("https://avatars.githubusercontent.com/u/1?v=4")).toBe("https://avatars.githubusercontent.com/u/1?v=4");
    expect(safeAvatar("https://lh3.googleusercontent.com/a/xyz")).toBe("https://lh3.googleusercontent.com/a/xyz");
    expect(safeAvatar("https://tracker.example/pixel.png")).toBeNull();
    expect(safeAvatar("http://avatars.githubusercontent.com/u/1")).toBeNull();
    expect(safeAvatar(undefined)).toBeNull();
  });

  it("shows no Sign in button while it isn't set up", async () => {
    mockFetch(null);
    render(<App />);
    await act(async () => {});
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.getAllByText(/while you talk/).length).toBeGreaterThan(0);
  });
});

describe("download needs a sign-in", () => {
  it("only starts Lumi's own release files after a sign-in", () => {
    expect(isReleaseFile(GH + "Lumi-windows-x64-setup.exe")).toBe(true);
    expect(isReleaseFile("https://evil.example/Lumi.exe")).toBe(false);
    expect(isReleaseFile("https://github.com/someone/else/releases/download/v1/x.exe")).toBe(false);
    expect(isReleaseFile(null)).toBe(false);
  });

  it("asks a signed-out visitor to sign in instead of downloading", async () => {
    mockFetch(RELEASE, { supabaseUrl: "https://abcdefghijklmnopqrst.supabase.co", supabaseAnonKey: "sb_publishable_" + "a".repeat(30) });
    vi.doMock("@supabase/supabase-js", () => ({
      createClient: () => ({
        auth: {
          getSession: async () => ({ data: { session: null } }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        },
      }),
    }));
    render(<App page="download" />);
    for (let i = 0; i < 6; i++) await act(async () => {});
    const link = document.querySelector('[data-platform="windows"] a') as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(GH + "Lumi-windows-x64-setup.exe");
    act(() => {
      link.click();
    });
    expect(sessionStorage.getItem("lumi-pending-download")).toBe(GH + "Lumi-windows-x64-setup.exe");
    vi.doUnmock("@supabase/supabase-js");
  });
});

describe("copy rules", () => {
  it("the footer credits Lohit Swarna", () => {
    render(<Footer />);
    expect(document.body.textContent).toMatch(/Built by Lohit Swarna/);
  });

  it("keeps the five join levels, asking by default", () => {
    expect(LEVELS.map((l) => l.id)).toEqual(["ask", "auto", "calendar", "quiet", "never"]);
    expect(LEVELS.find((l) => l.tag === "Default")?.id).toBe("ask");
  });

  it("names only the sign-ins Lumi offers today", () => {
    render(<FAQ />);
    expect(screen.getByRole("button", { name: "Do I need an account?" })).toBeTruthy();
    const src = readFileSync(join(__dirname, "sections/FAQ.tsx"), "utf8");
    expect(src).toMatch(/Google or GitHub/);
    expect(src).not.toMatch(/Microsoft or Claude|or Claude account/);
  });

  it("never mentions Botato anywhere in the site", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (!p.endsWith(".test.tsx")) files.push(p);
      }
    };
    walk(__dirname);
    walk(join(__dirname, "../public"));
    files.push(join(__dirname, "../index.html"));
    for (const f of files) {
      if (/\.(png|jpg|woff2?)$/.test(f)) continue;
      expect(readFileSync(f, "utf8").toLowerCase(), f).not.toContain("botato");
    }
  });
});

describe("menu bar", () => {
  it("has menus for the product, integrations, use cases and resources, and switches between light and dark", async () => {
    document.documentElement.classList.remove("light");
    document.body.dataset.page = "privacy";
    render(<App page="privacy" />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    for (const name of ["Product", "Integrations", "Use cases", "Resources"]) {
      expect(within(nav).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(nav).getByRole("link", { name: "Privacy" }).getAttribute("aria-current")).toBe("page");
    await act(async () => within(nav).getByRole("button", { name: "Resources" }).click());
    expect(within(nav).getByRole("link", { name: /GitHub/ })).toBeTruthy();
    await act(async () => screen.getByRole("button", { name: "Light mode" }).click());
    expect(document.documentElement.classList.contains("light")).toBe(true);
    await act(async () => screen.getByRole("button", { name: "Dark mode" }).click());
    expect(document.documentElement.classList.contains("light")).toBe(false);
    delete document.body.dataset.page;
  });
});

describe("help page", () => {
  it("covers installing, the first start, common problems, crashes and reporting a problem", () => {
    document.body.dataset.page = "help";
    render(<App page="help" />);
    for (const name of [/Install Lumi/, /The first start/, /Common problems/, /If Lumi crashes/, /Tell us about a problem/]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
    }
    const text = document.body.textContent ?? "";
    expect(text).toContain("Run anyway");
    expect(text).toContain("Open Anyway");
    expect(text).toContain("Never anything from your meetings");
    expect(text).toContain("Lumi never sends anything about a crash by itself");
    const report = screen.getByRole("link", { name: "Report a problem on GitHub" });
    expect(report.getAttribute("href")).toBe("https://github.com/Lohit-Swarna/lumi/issues/new?template=bug_report.yml");
    expect(report.getAttribute("rel")).toContain("noopener");
    // the header and the footer lead here
    expect(screen.getAllByRole("link", { name: "Help" }).some((a) => a.getAttribute("href")?.endsWith("help/"))).toBe(true);
    expect(screen.getByRole("link", { name: "Report a problem" }).getAttribute("href")).toContain("help/#report");
    delete document.body.dataset.page;
  });
});

describe("code signing policy", () => {
  it("says who signs, who approves and what Lumi sends, as SignPath Foundation asks", () => {
    document.body.dataset.page = "code-signing";
    render(<App page="code-signing" />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Free code signing provided by SignPath.io, certificate by SignPath Foundation.");
    expect(text).toMatch(/Approvers\s*Lohit Swarna/);
    expect(text).toMatch(/Lumi doesn't send anything about you or your meetings/);
    expect(screen.getByRole("link", { name: "Code signing policy" }).getAttribute("href")).toContain("code-signing/");
    delete document.body.dataset.page;
  });

  it("the Download page tells Mac and Windows users how to get past the first-run question", () => {
    render(<App page="download" />);
    expect(screen.getByRole("heading", { name: /If your computer asks first/ })).toBeTruthy();
    expect(document.body.textContent).toContain("Open Anyway");
    expect(document.body.textContent).toContain("Run anyway");
    expect(document.body.textContent).toContain("free code signing provided by SignPath.io, certificate by SignPath Foundation");
  });
});

describe("privacy policy (what Google's app review and the Chrome Web Store read)", () => {
  const plain = (s: string) =>
    s
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, " ");

  it("the Privacy page shows the whole written policy, with the Limited Use statement and its link", () => {
    document.body.dataset.page = "privacy";
    render(<App page="privacy" />);
    const text = (document.body.textContent ?? "").replace(/\s+/g, " ");
    for (const s of POLICY) {
      expect(screen.getByRole("heading", { name: s.title })).toBeTruthy();
      for (const p of s.paragraphs) expect(text).toContain(p);
    }
    expect(text).toContain(`Last updated ${LAST_UPDATED}`);
    expect(screen.getByRole("link", { name: "Google API Services User Data Policy" }).getAttribute("href")).toBe(GOOGLE_POLICY_URL);
    expect(screen.getByRole("link", { name: "Privacy policy" }).getAttribute("href")).toContain("privacy/#policy");
    delete document.body.dataset.page;
  });

  it("privacy/index.html carries the same policy as plain HTML, for readers that don't run the script", () => {
    const html = plain(readFileSync(join(__dirname, "..", "privacy", "index.html"), "utf8"));
    expect(html).toContain(`Last updated ${LAST_UPDATED}`);
    for (const s of POLICY) {
      expect(html).toContain(s.title);
      for (const p of s.paragraphs) expect(html).toContain(p);
    }
  });

  it("the home page links the privacy policy and says why Lumi reads a calendar, even without the script", () => {
    const html = readFileSync(join(__dirname, "..", "index.html"), "utf8");
    expect(html).toContain('href="./privacy/#policy"');
    expect(plain(html)).toContain("Lumi reads your upcoming meetings, read-only");
  });
});

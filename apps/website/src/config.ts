/**
 * Site-wide configuration. Every outbound link on the page is derived from the constants below, so a
 * release only needs this one file changed.
 *
 * Downloads come from the newest GitHub release ("latest/download"), which needs exact file names. The app's
 * build makes its own names with the version in them (see BUNDLE_NAMES); the release workflow uploads a copy of
 * each under the stable names in RELEASE_ASSETS, so the buttons never need changing for a new version.
 *
 * PLACEHOLDERS until the first public release:
 * - GITHUB_OWNER: the account that publishes the releases.
 * - SITE_URL: where this site is hosted (the Chrome extension's "Get Lumi" button points to it).
 * - CHROME_STORE_URL: empty until the Chrome Web Store listing exists; the site shows "Coming soon" for it.
 */
export const GITHUB_OWNER = "lumi-ai";
export const GITHUB_REPO = "lumi";
export const GITHUB_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;

/** This site. Keep in step with apps/extension/src/shared/pairing.ts GET_LUMI_URL (its #download section). */
export const SITE_URL = "https://lumi-ai.github.io/lumi/";

/** The releases page (every version, release notes). */
export const RELEASES_URL = `${GITHUB_URL}/releases`;

/** Base of the newest release's files. */
export const LATEST_DOWNLOAD = `${RELEASES_URL}/latest/download`;

/** Stable file names the release workflow uploads to every release (copies of the bundles below). */
export const RELEASE_ASSETS = {
  macArm: "Lumi-mac-arm64.dmg",
  macIntel: "Lumi-mac-x64.dmg",
  windows: "Lumi-windows-x64-setup.exe",
  linuxDeb: "Lumi-linux-x64.deb",
  linuxAppImage: "Lumi-linux-x64.AppImage",
} as const;

/** The app build's own file names for a version (default bundle names), which the stable names copy. */
export function bundleNames(version: string): Record<keyof typeof RELEASE_ASSETS, string> {
  return {
    macArm: `Lumi_${version}_aarch64.dmg`,
    macIntel: `Lumi_${version}_x64.dmg`,
    windows: `Lumi_${version}_x64-setup.exe`,
    linuxDeb: `Lumi_${version}_amd64.deb`,
    linuxAppImage: `Lumi_${version}_amd64.AppImage`,
  };
}

/** Chrome Web Store listing of the Lumi extension. PLACEHOLDER: empty means "coming soon". */
export const CHROME_STORE_URL = "";

export const DOWNLOAD_URLS = {
  /** macOS, Apple Silicon (.dmg). */
  macArm: `${LATEST_DOWNLOAD}/${RELEASE_ASSETS.macArm}`,
  /** macOS, Intel (.dmg). */
  macIntel: `${LATEST_DOWNLOAD}/${RELEASE_ASSETS.macIntel}`,
  /** Windows 10 and 11 installer (.exe). */
  windows: `${LATEST_DOWNLOAD}/${RELEASE_ASSETS.windows}`,
  /** Linux .deb package. */
  linuxDeb: `${LATEST_DOWNLOAD}/${RELEASE_ASSETS.linuxDeb}`,
  /** Linux AppImage. */
  linuxAppImage: `${LATEST_DOWNLOAD}/${RELEASE_ASSETS.linuxAppImage}`,
  /** Chrome extension. */
  chrome: CHROME_STORE_URL,
} as const;

export type DownloadKey = keyof typeof DOWNLOAD_URLS;

export const ISSUES_URL = `${GITHUB_URL}/issues`;

export const BOT_NAME = "Lumi";

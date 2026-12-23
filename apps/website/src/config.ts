/**
 * Site-wide configuration. Every outbound link on the page is derived from the constants below, so a
 * release only needs this one file changed.
 *
 * PLACEHOLDERS: the repository address and the installers are not published yet.
 * - GITHUB_URL: replace with the real repository once it is public.
 * - DOWNLOAD_URLS: an empty string means "not available yet" and the site shows a "Coming soon" state
 *   for that platform (the hero button then scrolls to the downloads section instead).
 *   Fill in the direct installer links when the first release is out.
 */
export const GITHUB_URL = "https://github.com/meetmind-ai/meetmind-ai";

/** The releases page. Used as a temporary target for the platforms that already have test builds. */
export const RELEASES_URL = `${GITHUB_URL}/releases`;

export const DOWNLOAD_URLS = {
  /** macOS, Apple Silicon (.dmg). Empty: coming soon. */
  macArm: "",
  /** macOS, Intel (.dmg). Empty: coming soon. */
  macIntel: "",
  /** Windows 10 and 11 installer (.exe). Empty: coming soon. */
  windows: "",
  /** Linux .deb package. PLACEHOLDER: points to the releases page for now. */
  linuxDeb: RELEASES_URL,
  /** Linux AppImage. PLACEHOLDER: points to the releases page for now. */
  linuxAppImage: RELEASES_URL,
  /** Chrome extension. PLACEHOLDER: points to the releases page until the store listing exists. */
  chrome: RELEASES_URL,
} as const;

export type DownloadKey = keyof typeof DOWNLOAD_URLS;

export const ISSUES_URL = `${GITHUB_URL}/issues`;

export const BOT_NAME = "Lumi";

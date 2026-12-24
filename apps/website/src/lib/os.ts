import type { DownloadKey } from "../config";

export type OS = "mac" | "windows" | "linux" | "mobile" | "unknown";

export interface OSHints {
  userAgent?: string;
  /** navigator.platform (deprecated but still widely set) */
  platform?: string;
  /** navigator.userAgentData.platform, where supported */
  uaDataPlatform?: string;
  /** navigator.userAgentData.mobile, where supported */
  uaDataMobile?: boolean;
  /** navigator.maxTouchPoints: iPadOS reports itself as a Mac but has touch */
  maxTouchPoints?: number;
}

/** Best guess of the visitor's operating system, from whatever the browser exposes. Pure and testable. */
export function detectOS(h: OSHints): OS {
  const ua = (h.userAgent ?? "").toLowerCase();
  const platform = (h.platform ?? "").toLowerCase();
  const hint = (h.uaDataPlatform ?? "").toLowerCase();

  if (h.uaDataMobile) return "mobile";
  if (/android|iphone|ipod|ipad|mobile|cros/.test(ua) || hint === "android" || hint === "ios" || hint === "chrome os") {
    return "mobile";
  }
  const macLike = hint === "macos" || platform.startsWith("mac") || ua.includes("mac os x") || ua.includes("macintosh");
  if (macLike) return (h.maxTouchPoints ?? 0) > 1 ? "mobile" : "mac";
  if (hint === "windows" || platform.startsWith("win") || ua.includes("windows")) return "windows";
  if (hint === "linux" || platform.includes("linux") || ua.includes("linux") || ua.includes("x11")) return "linux";
  return "unknown";
}

/** Reads the hints from the running browser. Returns "unknown" outside a browser. */
export function currentOS(): OS {
  if (typeof navigator === "undefined") return "unknown";
  const n = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } };
  return detectOS({
    userAgent: n.userAgent,
    platform: n.platform,
    uaDataPlatform: n.userAgentData?.platform,
    uaDataMobile: n.userAgentData?.mobile,
    maxTouchPoints: n.maxTouchPoints,
  });
}

export const OS_LABEL: Record<OS, string> = {
  mac: "macOS",
  windows: "Windows",
  linux: "Linux",
  mobile: "your computer",
  unknown: "your computer",
};

/** The download a given OS gets from the primary button. Macs get the Apple Silicon build. */
export const PRIMARY_DOWNLOAD: Record<OS, DownloadKey | null> = {
  mac: "macArm",
  windows: "windows",
  linux: "linuxAppImage",
  mobile: null,
  unknown: null,
};

/** Label and target of the primary download button for an OS and a set of download links. */
export function primaryDownload(os: OS, urls: Record<DownloadKey, string>): { label: string; href: string; ready: boolean } {
  const key = PRIMARY_DOWNLOAD[os];
  const label = key ? `Download for ${OS_LABEL[os]}` : "Download Lumi";
  const url = key ? urls[key] : "";
  return { label, href: url || "#download", ready: Boolean(url) };
}


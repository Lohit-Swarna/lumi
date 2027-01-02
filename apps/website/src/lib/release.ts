import { useEffect, useState } from "react";
import { LATEST_RELEASE_API, RELEASE_ASSETS, RELEASES_URL, type DownloadKey } from "../config";

export type ReleaseState =
  | { status: "loading" }
  | { status: "none" }
  | { status: "ready"; version: string; url: string; files: Partial<Record<DownloadKey, string>> };

interface GitHubRelease {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; browser_download_url?: string }[];
}

/** Turns GitHub's release answer into the files the site can offer. Pure and testable. */
export function readRelease(r: GitHubRelease | null | undefined): ReleaseState {
  if (!r || r.draft || !Array.isArray(r.assets)) return { status: "none" };
  const files: Partial<Record<DownloadKey, string>> = {};
  for (const [key, name] of Object.entries(RELEASE_ASSETS) as [DownloadKey, string][]) {
    const a = r.assets.find((x) => x.name === name);
    if (a?.browser_download_url?.startsWith("https://github.com/")) files[key] = a.browser_download_url;
  }
  if (Object.keys(files).length === 0) return { status: "none" };
  const url = r.html_url?.startsWith("https://github.com/") ? r.html_url : RELEASES_URL;
  return { status: "ready", version: (r.tag_name ?? "").replace(/^v/, ""), url, files };
}

let cached: Promise<ReleaseState> | null = null;

function fetchRelease(): Promise<ReleaseState> {
  if (!cached) {
    cached = fetch(LATEST_RELEASE_API, { headers: { Accept: "application/vnd.github+json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => readRelease(json as GitHubRelease | null))
      .catch(() => ({ status: "none" }) as ReleaseState);
  }
  return cached;
}

/** The newest published release, asked once per page load and shared by every component. */
export function useRelease(): ReleaseState {
  const [state, setState] = useState<ReleaseState>({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetchRelease().then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** For tests. */
export function resetReleaseCache() {
  cached = null;
}

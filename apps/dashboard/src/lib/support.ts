/**
 * Crash reports and quick fixes (GET/POST/DELETE /api/support/..., services/api/app/api/support.py).
 *
 * Nothing here sends a report anywhere. "Report on GitHub" opens GitHub's new-issue page with the report
 * filled in; the person reads it there and presses Submit themselves (or doesn't).
 */
import { request } from "./api";

export type CrashPreference = "not_asked" | "on" | "off";
export type CrashState = "new" | "sent" | "kept";

export interface CrashReport {
  id: string;
  created_at: string;
  last_seen_at: string;
  count: number;
  state: CrashState;
  source: "engine" | "desktop";
  kind: "exception" | "native" | "panic" | "engine_exit";
  app_version: string;
  engine_version: string;
  os: string;
  os_version: string;
  arch: string;
  error_type: string;
  message: string;
  where: string;
  stack: string[];
  during: string;
  summary: string;
}

export interface CrashList {
  preference: CrashPreference;
  /** a crash is waiting and the person hasn't said yes or no yet: ask once */
  ask: boolean;
  /** they said yes, and a new report is waiting */
  offer: boolean;
  reports: CrashReport[];
}

export interface CrashDetail {
  report: CrashReport;
  /** exactly what the GitHub issue will contain */
  text: string;
  issue_url: string;
  /** false when the code locations were shortened to fit the link */
  issue_has_everything: boolean;
}

export interface SupportAbout {
  app_version: string;
  engine_version: string;
  os: string;
  os_version: string;
  arch: string;
  desktop: boolean;
  text: string;
  issue_url: string;
}

const enc = encodeURIComponent;

export const support = {
  crashReports: () => request<CrashList>("GET", "/api/support/crash-reports"),
  crashReport: (id: string) => request<CrashDetail>("GET", `/api/support/crash-reports/${enc(id)}`),
  setCrashState: (id: string, state: CrashState) =>
    request<CrashReport>("POST", `/api/support/crash-reports/${enc(id)}/state`, { body: { state } }),
  deleteCrashReport: (id: string) => request<{ deleted: boolean }>("DELETE", `/api/support/crash-reports/${enc(id)}`),
  deleteAllCrashReports: () => request<{ deleted: number }>("DELETE", "/api/support/crash-reports"),
  setPreference: (crash_reports: CrashPreference) => request<unknown>("PUT", "/api/settings", { body: { privacy: { crash_reports } } }),
  about: () => request<SupportAbout>("GET", "/api/support/about"),
  restartEngine: () => request<{ restarting: boolean }>("POST", "/api/support/restart-engine"),
};

/** The help page on Lumi's website. */
export const HELP_URL = "https://lohit-swarna.github.io/lumi/help/";

/** Broadcast so the banner and the Help page stay in step after either one changes something. */
export const CRASH_CHANGED_EVENT = "lumi:crash-reports-changed";
export const crashChanged = () => window.dispatchEvent(new CustomEvent(CRASH_CHANGED_EVENT));

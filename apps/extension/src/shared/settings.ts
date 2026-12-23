// User settings. Stored in chrome.storage.local only (never storage.sync: the API token must not leave
// this browser profile).

import type { ResponsePolicy } from "./types";

export type ThemePref = "system" | "dark" | "light";

export interface Settings {
  backendUrl: string;
  apiToken: string;
  /** Empty means "same origin as the backend" (the backend serves the dashboard by default). */
  dashboardUrl: string;
  botName: string;
  responsePolicy: ResponsePolicy;
  voiceReplies: boolean;
  chatReplies: boolean;
  includeMic: boolean;
  /** Experimental: inject assistant speech into the outgoing Meet microphone. */
  speakIntoCall: boolean;
  spokenLanguage: string;
  translateTo: string;
  theme: ThemePref;
}

export const DEFAULT_SETTINGS: Settings = {
  backendUrl: "http://localhost:8000",
  apiToken: "",
  dashboardUrl: "",
  botName: "Lumi",
  responsePolicy: "suggest",
  voiceReplies: false,
  chatReplies: true,
  includeMic: false,
  speakIntoCall: false,
  spokenLanguage: "",
  translateTo: "",
  theme: "system",
};

export const SETTINGS_KEY = "settings";

const POLICIES: ResponsePolicy[] = ["auto", "suggest", "silent"];
const THEMES: ThemePref[] = ["system", "dark", "light"];

/** Normalise a backend / dashboard URL: trim, add http:// when missing, drop trailing slashes. */
export function normalizeBaseUrl(input: string): string {
  let url = input.trim();
  if (!url) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) return "";
  if (!/^https?:\/\//i.test(url)) url = "http://" + url;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return "";
  }
}

/** Coerce anything read from storage into a valid Settings object. */
export function sanitizeSettings(raw: unknown): Settings {
  const s: Record<string, unknown> = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const str = (k: keyof Settings, max = 500): string =>
    typeof s[k] === "string" ? (s[k] as string).slice(0, max) : (DEFAULT_SETTINGS[k] as string);
  const bool = (k: keyof Settings): boolean => (typeof s[k] === "boolean" ? (s[k] as boolean) : (DEFAULT_SETTINGS[k] as boolean));
  const backendUrl = normalizeBaseUrl(str("backendUrl")) || DEFAULT_SETTINGS.backendUrl;
  const policy = POLICIES.includes(s.responsePolicy as ResponsePolicy) ? (s.responsePolicy as ResponsePolicy) : DEFAULT_SETTINGS.responsePolicy;
  const theme = THEMES.includes(s.theme as ThemePref) ? (s.theme as ThemePref) : DEFAULT_SETTINGS.theme;
  return {
    backendUrl,
    apiToken: str("apiToken", 4096).trim(),
    dashboardUrl: normalizeBaseUrl(str("dashboardUrl")),
    botName: str("botName", 60).trim() || DEFAULT_SETTINGS.botName,
    responsePolicy: policy,
    voiceReplies: bool("voiceReplies"),
    chatReplies: bool("chatReplies"),
    includeMic: bool("includeMic"),
    speakIntoCall: bool("speakIntoCall"),
    spokenLanguage: str("spokenLanguage", 20).trim(),
    translateTo: str("translateTo", 20).trim(),
    theme,
  };
}

/** Assistant name that older versions saved as the default, before the product was renamed to Lumi. */
export const LEGACY_DEFAULT_BOT_NAME = "Nova";

/**
 * One-time migration for settings saved by older versions: the old default assistant name becomes "Lumi"
 * (a name the user picked themselves is kept). Returns the migrated object, or null when nothing changes.
 */
export function migrateSettings(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "object" || raw === null) return null;
  const s = raw as Record<string, unknown>;
  if (s.botName === LEGACY_DEFAULT_BOT_NAME) return { ...s, botName: DEFAULT_SETTINGS.botName };
  return null;
}

export async function migrateStoredSettings(storage: chrome.storage.StorageArea = chrome.storage.local): Promise<boolean> {
  const got = await storage.get(SETTINGS_KEY);
  const next = migrateSettings(got[SETTINGS_KEY]);
  if (!next) return false;
  await storage.set({ [SETTINGS_KEY]: next });
  return true;
}

export async function loadSettings(storage: chrome.storage.StorageArea = chrome.storage.local): Promise<Settings> {
  const got = await storage.get(SETTINGS_KEY);
  return sanitizeSettings(got[SETTINGS_KEY]);
}

export async function saveSettings(
  patch: Partial<Settings>,
  storage: chrome.storage.StorageArea = chrome.storage.local,
): Promise<Settings> {
  const current = await loadSettings(storage);
  const next = sanitizeSettings({ ...current, ...patch });
  await storage.set({ [SETTINGS_KEY]: next });
  return next;
}

export function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** Origin pattern for chrome.permissions (only needed for non-local backends). */
export function originPattern(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

export function dashboardBase(s: Settings): string {
  return s.dashboardUrl || s.backendUrl;
}

export function meetingDashboardUrl(s: Settings, meetingId: string): string {
  return `${dashboardBase(s)}/meetings/${encodeURIComponent(meetingId)}`;
}

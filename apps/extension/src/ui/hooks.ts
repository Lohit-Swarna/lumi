import { useCallback, useEffect, useState } from "react";
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings, saveSettings, sanitizeSettings, type Settings, type ThemePref } from "../shared/settings";
import { FEED_KEY, IDLE_SESSION, MEET_TABS_KEY, SESSION_KEY, type MeetState, type SessionState } from "../shared/state";
import { emptyFeed, type Feed } from "../shared/feed";
import { testConnection, type ConnectionReport } from "../shared/backend";
import { PROMPTS_KEY, type JoinPrompt } from "../shared/companion";
import { PAIRING_KEY, linkLabel, sanitizePairState, type LumiLink, type PairState } from "../shared/pairing";
import { sendToWorker } from "../shared/messages";

function useStorageValue<T>(area: "local" | "session", key: string, map: (raw: unknown) => T): T | undefined {
  const [value, setValue] = useState<T | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const store = chrome.storage[area];
    void store.get(key).then((got) => alive && setValue(map(got[key])));
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, changedArea: string) => {
      if (changedArea === area && key in changes) setValue(map(changes[key].newValue));
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area, key]);
  return value;
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => Promise<Settings>, boolean] {
  const value = useStorageValue("local", SETTINGS_KEY, sanitizeSettings);
  const update = useCallback((patch: Partial<Settings>) => saveSettings(patch), []);
  return [value ?? DEFAULT_SETTINGS, update, value !== undefined];
}

export function useSession(): SessionState {
  return useStorageValue("session", SESSION_KEY, (raw) => ({ ...IDLE_SESSION, ...(raw as Partial<SessionState> | undefined) })) ?? IDLE_SESSION;
}

export function useFeed(): Feed {
  return useStorageValue("session", FEED_KEY, (raw) => (raw as Feed | undefined) ?? emptyFeed()) ?? emptyFeed();
}

export function useMeetTabs(): Record<string, MeetState> {
  return useStorageValue("session", MEET_TABS_KEY, (raw) => (raw as Record<string, MeetState> | undefined) ?? {}) ?? {};
}

/** Lumi's open "Can I join in?" prompts, by tab id. */
export function usePrompts(): Record<string, JoinPrompt> {
  return useStorageValue("session", PROMPTS_KEY, (raw) => (raw as Record<string, JoinPrompt> | undefined) ?? {}) ?? {};
}

/** The tab the UI is about: ?tabId= override (tests), else the active tab of this window. */
export function useTargetTab(): chrome.tabs.Tab | null {
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  useEffect(() => {
    const forced = new URLSearchParams(location.search).get("tabId");
    let alive = true;
    const refresh = async () => {
      let t: chrome.tabs.Tab | undefined;
      if (forced) t = await chrome.tabs.get(Number(forced)).catch(() => undefined);
      else [t] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (alive) setTab(t ?? null);
    };
    void refresh();
    if (forced) return () => void (alive = false);
    const onActivated = () => void refresh();
    const onUpdated = (_id: number, info: { url?: string; title?: string; status?: string }) => {
      if (info.url || info.title || info.status === "complete") void refresh();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      alive = false;
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);
  return tab;
}

function applyTheme(pref: ThemePref): void {
  const light = pref === "light" || (pref === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.classList.toggle("light", light);
}

/** Apply the theme preference (or a ?theme= override used for screenshots). */
export function useTheme(pref: ThemePref): void {
  useEffect(() => {
    const forced = new URLSearchParams(location.search).get("theme") as ThemePref | null;
    const effective = forced === "light" || forced === "dark" ? forced : pref;
    applyTheme(effective);
    if (effective !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [pref]);
}

/** Apply the stored theme before React renders, to avoid a flash. */
export async function preloadTheme(): Promise<void> {
  const forced = new URLSearchParams(location.search).get("theme") as ThemePref | null;
  if (forced === "light" || forced === "dark") return applyTheme(forced);
  const s = await loadSettings().catch(() => DEFAULT_SETTINGS);
  applyTheme(s.theme);
}

export function useConnection(settings: Settings, ready: boolean): [ConnectionReport | null, () => void, boolean] {
  const [report, setReport] = useState<ConnectionReport | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(() => {
    setBusy(true);
    void testConnection(settings)
      .then(setReport)
      .finally(() => setBusy(false));
  }, [settings.backendUrl, settings.apiToken]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ready) run();
  }, [ready, run]);
  return [report, run, busy];
}

/** Re-render every `ms` (for elapsed timers). */
export function useTick(ms: number, on = true): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return now;
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return h ? `${h}:${mm}:${String(sec).padStart(2, "0")}` : `${mm}:${String(sec).padStart(2, "0")}`;
}

export interface LumiStatus {
  pairing: PairState;
  /** A team address from "For IT teams" is set. */
  team: boolean;
  link: LumiLink;
  /** Looking for Lumi right now. */
  busy: boolean;
  /** Ask again (force: even when connected). */
  refresh: (force?: boolean) => void;
}

/**
 * Lumi on this computer (pairing state kept by the service worker), or the team's Lumi. Opening a page asks the
 * worker to pair when it is not connected yet ("when the side panel opens").
 */
export function useLumi(settings: Settings, ready: boolean): LumiStatus {
  const pairing = useStorageValue("local", PAIRING_KEY, sanitizePairState) ?? sanitizePairState(undefined);
  const [busy, setBusy] = useState(false);
  const team = !!settings.backendUrl;
  const refresh = useCallback(
    (force = false) => {
      setBusy(true);
      void sendToWorker({ target: "sw", kind: "pair/refresh", force })
        .catch(() => undefined)
        .finally(() => setBusy(false));
    },
    [],
  );
  useEffect(() => {
    if (ready && !team) refresh(false);
  }, [ready, team, refresh]);
  const link = busy && pairing.status !== "paired" && pairing.status !== "starting" && !team ? { tone: "idle" as const, text: "Looking for Lumi\u2026" } : linkLabel(pairing, team);
  return { pairing, team, link, busy, refresh };
}

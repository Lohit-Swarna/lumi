// Automatic pairing with the Lumi app on this computer (contract v4, "Extension pairing").
//
// The desktop app registers a Chrome native messaging host named `ai.lumi.desktop`. The extension sends
// {"type": "pair", "version": 1} and gets back where Lumi listens on this computer plus a key that only
// works for the extension. Nothing is typed by the user. If the app is installed but closed, the host
// starts it and answers "starting"/"not_running"; the extension retries for a while. If the host is
// missing, the user is offered the download page.
//
// Pure helpers plus a transport-injectable pairing routine, so everything here is unit tested.

export const NATIVE_HOST = "ai.lumi.desktop";
export const PAIRING_KEY = "pairing";

/**
 * Where "Get Lumi" sends people who do not have the app yet: the download section of the Lumi website.
 * PLACEHOLDER until the website has its final address (keep in step with apps/website/src/config.ts SITE_URL).
 */
export const GET_LUMI_URL = "https://lohit-swarna.github.io/lumi/#download";

export interface PairedAccount {
  name: string;
  email: string;
  picture: string;
}

/**
 * - `paired`: connected to Lumi on this computer.
 * - `starting`: the app is opening (the host started it); retrying.
 * - `missing`: Lumi is not installed on this computer (no native host) - offer the download.
 * - `closed`: the app is installed but did not answer (closed, or still starting after all retries).
 * - `checking`: a pairing attempt is running and nothing is known yet.
 */
export type PairStatus = "checking" | "paired" | "starting" | "missing" | "closed";

export interface PairState {
  status: PairStatus;
  engineUrl: string;
  token: string;
  account: PairedAccount | null;
  appVersion: string;
  /** Epoch ms of the last answer (or failure). */
  checkedAt: number;
}

export const UNPAIRED: PairState = { status: "checking", engineUrl: "", token: "", account: null, appVersion: "", checkedAt: 0 };

/** One parsed reply of the host. */
export type HostReply =
  | { type: "paired"; engineUrl: string; token: string; account: PairedAccount | null; appVersion: string }
  | { type: "starting" }
  | { type: "not_running" }
  | { type: "error"; message: string };

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const str = (v: unknown, max = 4096): string => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * Only a loopback http address is accepted from the host: the engine always runs on this computer, so
 * audio never leaves it because of a bad reply.
 */
export function safeEngineUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:") return "";
    if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost" && u.hostname !== "[::1]") return "";
    if (u.username || u.password) return "";
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}

export function parseHostReply(raw: unknown): HostReply {
  if (!isObj(raw) || typeof raw.type !== "string") return { type: "error", message: "unexpected reply" };
  switch (raw.type) {
    case "paired": {
      const engineUrl = safeEngineUrl(raw.engine_url);
      const token = str(raw.token).trim();
      if (!engineUrl || !token) return { type: "error", message: "incomplete pairing reply" };
      const a = raw.account;
      const account = isObj(a) && (str(a.name) || str(a.email))
        ? { name: str(a.name, 200), email: str(a.email, 320), picture: str(a.picture, 2048) }
        : null;
      return { type: "paired", engineUrl, token, account, appVersion: str(raw.app_version, 40) };
    }
    case "starting":
    case "not_running":
      return { type: raw.type };
    case "error":
      return { type: "error", message: str(raw.message, 500) || "error" };
    default:
      return { type: "error", message: "unexpected reply" };
  }
}

/** What a failed connectNative means (Chrome's lastError messages). */
export function classifyNativeError(message: string): "missing" | "closed" {
  const m = message.toLowerCase();
  // "Specified native messaging host not found." / "Access to the specified native messaging host is forbidden."
  if (m.includes("not found") || m.includes("forbidden") || m.includes("invalid native messaging host")) return "missing";
  // "Native host has exited." / "Error when communicating with the native messaging host." / timeouts
  return "closed";
}

/** Transport: one request, one reply. Rejects with an Error whose message is Chrome's lastError. */
export type NativeSend = (host: string, msg: unknown) => Promise<unknown>;

/** chrome.runtime.connectNative: post the request, resolve with the first message, reject on disconnect. */
export function connectNativeSend(timeoutMs = 8000): NativeSend {
  return (host, msg) =>
    new Promise((resolve, reject) => {
      let port: chrome.runtime.Port;
      try {
        port = chrome.runtime.connectNative(host);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
        return;
      }
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        fn();
        try {
          port.disconnect();
        } catch {
          /* already gone */
        }
      };
      const timer = setTimeout(() => finish(() => reject(new Error("No answer from the Lumi app in time."))), timeoutMs);
      port.onMessage.addListener((reply: unknown) => finish(() => resolve(reply)));
      port.onDisconnect.addListener(() => {
        const message = chrome.runtime.lastError?.message ?? "Native host has exited.";
        finish(() => reject(new Error(message)));
      });
      try {
        port.postMessage(msg);
      } catch (e) {
        finish(() => reject(e instanceof Error ? e : new Error(String(e))));
      }
    });
}

export interface PairOptions {
  /** Attempts while the app reports not_running/starting (it is opening). */
  attempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Called with intermediate states (e.g. "starting") so the UI can show progress. */
  onProgress?: (s: PairState) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Pair with the Lumi app: retries while it is starting, gives up early when it is not installed.
 * Never throws.
 */
export async function pair(send: NativeSend, opts: PairOptions = {}): Promise<PairState> {
  const attempts = opts.attempts ?? 12;
  const delayMs = opts.delayMs ?? 1500;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const base = { ...UNPAIRED };
  for (let i = 0; i < attempts; i++) {
    let reply: HostReply;
    try {
      reply = parseHostReply(await send(NATIVE_HOST, { type: "pair", version: 1 }));
    } catch (e) {
      const kind = classifyNativeError(e instanceof Error ? e.message : String(e));
      if (kind === "missing") return { ...base, status: "missing", checkedAt: now() };
      // The app may be restarting (the host exits after every reply): try again a few times.
      if (i >= 2) return { ...base, status: "closed", checkedAt: now() };
      await sleep(delayMs);
      continue;
    }
    if (reply.type === "paired") {
      return { status: "paired", engineUrl: reply.engineUrl, token: reply.token, account: reply.account, appVersion: reply.appVersion, checkedAt: now() };
    }
    if (reply.type === "error") return { ...base, status: "closed", checkedAt: now() };
    opts.onProgress?.({ ...base, status: "starting", checkedAt: now() });
    if (i < attempts - 1) await sleep(delayMs);
  }
  return { ...base, status: "closed", checkedAt: now() };
}

/** Coerce a stored value into a PairState. */
export function sanitizePairState(raw: unknown): PairState {
  if (!isObj(raw)) return { ...UNPAIRED };
  const statuses: PairStatus[] = ["checking", "paired", "starting", "missing", "closed"];
  const status = statuses.includes(raw.status as PairStatus) ? (raw.status as PairStatus) : "checking";
  const engineUrl = safeEngineUrl(raw.engineUrl);
  const token = str(raw.token).trim();
  const a = raw.account;
  return {
    status: status === "paired" && (!engineUrl || !token) ? "checking" : status,
    engineUrl,
    token,
    account: isObj(a) ? { name: str(a.name, 200), email: str(a.email, 320), picture: str(a.picture, 2048) } : null,
    appVersion: str(raw.appVersion, 40),
    checkedAt: typeof raw.checkedAt === "number" ? raw.checkedAt : 0,
  };
}

/** Name shown in "Signed in as …": the account name, else its email. */
export function accountLabel(a: PairedAccount | null): string {
  return (a?.name || a?.email || "").trim();
}

export type LumiLink = { tone: "ok" | "warn" | "bad" | "idle"; text: string };

/** One plain line about the connection to Lumi, for the popup, side panel and options. */
export function linkLabel(p: PairState, team: boolean): LumiLink {
  if (team) return { tone: "ok", text: "Connected to your team's Lumi" };
  switch (p.status) {
    case "paired":
      return { tone: "ok", text: "Connected to Lumi" };
    case "starting":
      return { tone: "warn", text: "Lumi is starting\u2026" };
    case "missing":
    case "closed":
      return { tone: "bad", text: "Open Lumi on this computer" };
    default:
      return { tone: "idle", text: "Looking for Lumi\u2026" };
  }
}

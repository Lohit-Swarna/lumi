/**
 * The phone side of phone reading (docs/architecture/phone.md): pair with the code from the QR link,
 * keep this phone's key in localStorage, and make sealed read-only requests.
 */
import { b64d, SealError, seal, unseal } from "./crypto";
import type { PhoneMeeting, PhoneMeetingCard, PhoneSearch } from "./types";

const STORE = "lumi.phone";
/** Sent on window when the computer says this phone is no longer paired. */
export const UNPAIRED_EVENT = "lumi-phone-unpaired";

export interface Pairing {
  device: string;
  key: string; // base64url
  name: string;
  pairedAt: string;
}

export type PhoneErrorKind = "offline" | "unpaired" | "expired" | "clock" | "busy" | "server";

export class PhoneError extends Error {
  kind: PhoneErrorKind;
  constructor(kind: PhoneErrorKind, message: string = kind) {
    super(message);
    this.kind = kind;
  }
}

type Fetch = typeof fetch;

export function loadPairing(store: Storage = localStorage): Pairing | null {
  try {
    const p = JSON.parse(store.getItem(STORE) ?? "null");
    return p && typeof p.device === "string" && typeof p.key === "string" ? (p as Pairing) : null;
  } catch {
    return null;
  }
}

export function savePairing(p: Pairing, store: Storage = localStorage): void {
  store.setItem(STORE, JSON.stringify(p));
}

export function forgetPairing(store: Storage = localStorage): void {
  store.removeItem(STORE);
}

/** "#p=<pairing id>.<key>" from the QR link, or null. */
export function pairingCode(hash: string): { id: string; key: Uint8Array } | null {
  const m = /^#p=([A-Za-z0-9_-]{6,40})\.([A-Za-z0-9_-]{43})$/.exec(hash);
  if (!m) return null;
  try {
    const key = b64d(m[2]);
    return key.length === 32 ? { id: m[1], key } : null;
  } catch {
    return null;
  }
}

/** A friendly name for this phone, shown in Lumi's list of paired phones. */
export function deviceName(ua: string = navigator.userAgent): string {
  const os = /Android/i.test(ua) ? "Android phone" : /iPhone/i.test(ua) ? "iPhone" : /iPad/i.test(ua) ? "iPad" : /Mobile/i.test(ua) ? "Phone" : "Browser";
  const browser = /SamsungBrowser/i.test(ua)
    ? "Samsung Internet"
    : /EdgA?\//i.test(ua)
      ? "Edge"
      : /Firefox|FxiOS/i.test(ua)
        ? "Firefox"
        : /OPR\//i.test(ua)
          ? "Opera"
          : /Chrome|CriOS/i.test(ua)
            ? "Chrome"
            : /Safari/i.test(ua)
              ? "Safari"
              : "";
  return browser ? `${os} · ${browser}` : os;
}

async function post(fetcher: Fetch, path: string, body: unknown): Promise<Response> {
  try {
    return await fetcher(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
    });
  } catch {
    throw new PhoneError("offline");
  }
}

export async function pair(code: { id: string; key: Uint8Array }, name = deviceName(), fetcher: Fetch = fetch): Promise<Pairing> {
  const r = await post(fetcher, "/api/pair", { p: code.id, c: seal(code.key, { name }, "pair", code.id) });
  if (r.status === 410) throw new PhoneError("expired");
  if (r.status === 429) throw new PhoneError("busy");
  if (!r.ok) throw new PhoneError("server", `HTTP ${r.status}`);
  const { c } = (await r.json()) as { c: string };
  let reply: { device: string; key: string; name: string };
  try {
    reply = unseal(code.key, c, "pair-reply", code.id);
  } catch (e) {
    throw new PhoneError("server", e instanceof SealError ? "The answer couldn't be opened" : String(e));
  }
  return { device: reply.device, key: reply.key, name: reply.name, pairedAt: new Date().toISOString() };
}

let counter = 0;

export async function call<T>(p: Pairing, op: string, args: Record<string, unknown> = {}, fetcher: Fetch = fetch, now = Date.now()): Promise<T> {
  const key = b64d(p.key);
  const id = `${now.toString(36)}${(counter++).toString(36)}`;
  const r = await post(fetcher, "/api/rpc", { d: p.device, c: seal(key, { op, args, ts: now, id }, "rpc", p.device) });
  if (r.status === 401) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(UNPAIRED_EVENT));
    throw new PhoneError("unpaired");
  }
  if (r.status === 429) throw new PhoneError("busy");
  if (r.status === 403) throw new PhoneError("offline", "Only phones on the same network can connect");
  if (!r.ok) throw new PhoneError("server", `HTTP ${r.status}`);
  const { c } = (await r.json()) as { c: string };
  const body = unseal<{ ok: boolean; id: string; data?: T; error?: string }>(key, c, "rpc-reply", p.device);
  if (body.id !== id) throw new PhoneError("server", "An answer to another request came back");
  if (!body.ok) throw new PhoneError(body.error === "clock" ? "clock" : "server", body.error ?? "Something went wrong");
  return body.data as T;
}

export const phoneApi = {
  list: (p: Pairing, f?: Fetch) => call<{ meetings: PhoneMeetingCard[] }>(p, "list", {}, f).then((r) => r.meetings),
  meeting: (p: Pairing, id: string, f?: Fetch) => call<PhoneMeeting>(p, "meeting", { id }, f),
  search: (p: Pairing, q: string, f?: Fetch) => call<PhoneSearch>(p, "search", { q }, f),
};


/**
 * Sealing for the phone channel, the twin of services/api/app/phone/crypto.py: ChaCha20-Poly1305
 * (RFC 8439), 12-byte random nonce, JSON plaintext, wire form base64url(nonce || ciphertext || tag),
 * associated data "lumi-phone/1|<purpose>|<id>".
 *
 * The phone opens Lumi over plain http on the home network, where browsers offer no WebCrypto, so the
 * cipher is @noble/ciphers (pure JavaScript, audited). Random bytes come from crypto.getRandomValues,
 * which browsers do offer there.
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";

export const VERSION = "lumi-phone/1";
const NONCE = 12;
const enc = new TextEncoder();
const dec = new TextDecoder();

export class SealError extends Error {}

export function b64e(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64d(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new SealError("not base64url");
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

const aad = (purpose: string, id: string) => enc.encode(`${VERSION}|${purpose}|${id}`);

export function seal(key: Uint8Array, obj: unknown, purpose: string, id: string, nonce = randomBytes(NONCE)): string {
  const ct = chacha20poly1305(key, nonce, aad(purpose, id)).encrypt(enc.encode(JSON.stringify(obj)));
  const out = new Uint8Array(NONCE + ct.length);
  out.set(nonce);
  out.set(ct, NONCE);
  return b64e(out);
}

export function unseal<T = unknown>(key: Uint8Array, text: string, purpose: string, id: string): T {
  const raw = b64d(text);
  if (raw.length < NONCE + 16) throw new SealError("too short");
  let body: Uint8Array;
  try {
    body = chacha20poly1305(key, raw.subarray(0, NONCE), aad(purpose, id)).decrypt(raw.subarray(NONCE));
  } catch {
    throw new SealError("cannot open");
  }
  return JSON.parse(dec.decode(body)) as T;
}

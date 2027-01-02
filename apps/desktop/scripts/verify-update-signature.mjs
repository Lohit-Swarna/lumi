#!/usr/bin/env node
// Checks Lumi's update signatures the way the installed app does, so a release whose updates the app would
// refuse (a key that doesn't match, a file changed after it was signed) fails in CI instead of leaving
// people on an old version.
//
// The formats are minisign's, as `tauri signer` writes them:
//   public key (LUMI_UPDATER_PUBKEY): base64 of "untrusted comment: …\n" + base64("Ed" + key id (8) + key (32))
//   signature  (<file>.sig, latest.json "signature"): base64 of
//     "untrusted comment: …\n" + base64(alg (2) + key id (8) + sig (64)) + "\ntrusted comment: …\n" + base64(global sig (64))
//   alg "ED": Ed25519 over BLAKE2b-512(file); "Ed" (legacy): Ed25519 over the file itself.
//   The global signature is Ed25519 over sig (64) + the trusted comment's text.
//
// Usage:
//   node verify-update-signature.mjs file <pubkey> <file> <file.sig>
//   node verify-update-signature.mjs latest <pubkey> <latest.json> --version 1.2.3 --repo owner/name [--tag v1.2.3]
//     downloads every platform's file from latest.json and checks its signature, its version and its address.
//   <pubkey> may be the key itself or "env:NAME" to read it from an environment variable.

import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const b64 = (s, what) => {
  const t = String(s).trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(t)) throw new Error(`${what} is not base64`);
  return Buffer.from(t, "base64");
};

/** The minisign text inside a tauri key or signature (which is base64 of that text). */
function innerText(value, what) {
  const text = b64(value, what).toString("utf8");
  if (!text.startsWith("untrusted comment:")) throw new Error(`${what} is not a minisign ${what} (no "untrusted comment" line)`);
  return text.split(/\r?\n/);
}

export function parsePublicKey(value) {
  const lines = innerText(value, "public key");
  const raw = b64(lines[1] ?? "", "public key");
  if (raw.length !== 42 || raw.subarray(0, 2).toString("latin1") !== "Ed") throw new Error("public key has the wrong length or algorithm");
  const keyId = raw.subarray(2, 10);
  const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw.subarray(10)]), format: "der", type: "spki" });
  return { keyId, keyIdHex: Buffer.from(keyId).reverse().toString("hex").toUpperCase(), key };
}

export function parseSignature(value) {
  const lines = innerText(value, "signature");
  const raw = b64(lines[1] ?? "", "signature");
  if (raw.length !== 74) throw new Error("signature has the wrong length");
  const alg = raw.subarray(0, 2).toString("latin1");
  if (alg !== "ED" && alg !== "Ed") throw new Error(`signature algorithm ${JSON.stringify(alg)} is unknown`);
  const trusted = lines[2] ?? "";
  if (!trusted.startsWith("trusted comment: ")) throw new Error("signature has no trusted comment");
  const globalSig = b64(lines[3] ?? "", "signature");
  if (globalSig.length !== 64) throw new Error("signature's global signature has the wrong length");
  return { alg, keyId: raw.subarray(2, 10), sig: raw.subarray(10), trustedComment: trusted.slice("trusted comment: ".length), globalSig };
}

async function fileDigest(path, alg) {
  if (alg === "Ed") return readFileSync(path);
  const h = createHash("blake2b512");
  await pipeline(createReadStream(path), h);
  return h.digest();
}

/** Throws when `signature` is not a valid signature of the file at `path` by `pubkey`. */
export async function verifyFile(pubkey, path, signature) {
  const pk = parsePublicKey(pubkey);
  const s = parseSignature(signature);
  if (!pk.keyId.equals(s.keyId)) {
    const sigId = Buffer.from(s.keyId).reverse().toString("hex").toUpperCase();
    throw new Error(`signed with key ${sigId}, but the app trusts key ${pk.keyIdHex} (TAURI_SIGNING_PRIVATE_KEY and LUMI_UPDATER_PUBKEY don't belong together)`);
  }
  const message = await fileDigest(path, s.alg);
  if (!edVerify(null, message, pk.key, s.sig)) throw new Error("the file does not match its signature (changed after it was signed?)");
  const global = Buffer.concat([s.sig, Buffer.from(s.trustedComment, "utf8")]);
  if (!edVerify(null, global, pk.key, s.globalSig)) throw new Error("the signature's trusted comment was changed");
  return { keyId: pk.keyIdHex, trustedComment: s.trustedComment };
}

const readKey = (arg) => {
  if (arg?.startsWith("env:")) {
    const v = process.env[arg.slice(4)];
    if (!v?.trim()) throw new Error(`${arg.slice(4)} is empty`);
    return v;
  }
  if (!arg) throw new Error("no public key given");
  return arg;
};

/** Problems with latest.json itself (no downloads). */
export function checkLatestJson(j, { version, repo, tag }) {
  const problems = [];
  if (j?.version?.replace(/^v/, "") !== version) problems.push(`version is ${JSON.stringify(j?.version)}, expected ${version}`);
  const platforms = Object.entries(j?.platforms ?? {});
  if (!platforms.length) problems.push("no platforms");
  const prefix = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag ?? `v${version}`)}/`;
  for (const [name, p] of platforms) {
    if (typeof p?.url !== "string" || !p.url.startsWith(prefix)) problems.push(`${name}: url ${JSON.stringify(p?.url)} is not a file of this release (${prefix}…)`);
    if (typeof p?.signature !== "string" || !p.signature.trim()) problems.push(`${name}: no signature`);
  }
  return problems;
}

async function download(url, path, token) {
  const headers = { "user-agent": "lumi-release-check" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download ${url}: HTTP ${res.status}`);
  const { createWriteStream } = await import("node:fs");
  await pipeline(Readable.fromWeb(res.body), createWriteStream(path));
}

async function main(argv) {
  const [mode, ...rest] = argv;
  if (mode === "file") {
    const [key, file, sigPath] = rest;
    const r = await verifyFile(readKey(key), file, readFileSync(sigPath, "utf8"));
    console.log(`ok  ${file}  (key ${r.keyId}; ${r.trustedComment})`);
    return 0;
  }
  if (mode === "latest") {
    const [key, jsonPath, ...opts] = rest;
    const opt = (n) => { const i = opts.indexOf(n); return i >= 0 ? opts[i + 1] : undefined; };
    const version = opt("--version"), repo = opt("--repo"), tag = opt("--tag");
    if (!version || !repo) throw new Error("latest needs --version and --repo");
    const pubkey = readKey(key);
    const j = JSON.parse(readFileSync(jsonPath, "utf8"));
    const problems = checkLatestJson(j, { version, repo, tag });
    // Draft releases' files are only downloadable through the API, so the caller can pass a directory
    // with the release's files already downloaded (--files dir); otherwise they are fetched by URL.
    const filesDir = opt("--files");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = filesDir ?? mkdtempSync(join(tmpdir(), "lumi-update-"));
    for (const [name, p] of Object.entries(j.platforms ?? {})) {
      if (typeof p?.url !== "string" || typeof p?.signature !== "string") continue;
      const file = join(dir, decodeURIComponent(p.url.split("/").pop()));
      try {
        if (!filesDir) await download(p.url, file, process.env.GH_TOKEN);
        const r = await verifyFile(pubkey, file, p.signature);
        console.log(`ok  ${name}  ${p.url.split("/").pop()}  (key ${r.keyId})`);
      } catch (e) {
        problems.push(`${name}: ${e.message}`);
      }
    }
    for (const p of problems) console.error(`::error::latest.json: ${p}`);
    return problems.length ? 1 : 0;
  }
  console.error("usage: verify-update-signature.mjs file <pubkey|env:NAME> <file> <file.sig>\n" +
    "       verify-update-signature.mjs latest <pubkey|env:NAME> <latest.json> --version X --repo owner/name [--tag T] [--files dir]");
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(`::error::${e.message}`); process.exit(1); });
}

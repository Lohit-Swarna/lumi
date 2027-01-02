// node --test scripts/verify-update-signature.test.mjs
// The fixtures were made with `tauri signer generate` / `tauri signer sign` and two throw-away test keys
// (their private halves were never kept). payload.txt is signed with key A.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkLatestJson, parsePublicKey, parseSignature, verifyFile } from "./verify-update-signature.mjs";

const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "update-signature");
const keyA = readFileSync(join(dir, "key-a.pub"), "utf8");
const keyB = readFileSync(join(dir, "key-b.pub"), "utf8");
const payload = join(dir, "payload.txt");
const sig = readFileSync(join(dir, "payload.txt.sig"), "utf8");

test("a file signed with the matching key verifies", async () => {
  const r = await verifyFile(keyA, payload, sig);
  assert.equal(r.keyId, parsePublicKey(keyA).keyIdHex);
  assert.match(r.trustedComment, /file:payload\.txt/);
  // the key id is the one minisign prints in the public key's comment
  const comment = Buffer.from(keyA.trim(), "base64").toString("utf8").split("\n")[0];
  assert.ok(comment.endsWith(r.keyId), comment);
});

test("another key is refused, naming both key ids", async () => {
  await assert.rejects(verifyFile(keyB, payload, sig), /don't belong together/);
});

test("a changed file is refused", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "lumi-sig-"));
  const f = join(tmp, "payload.txt");
  copyFileSync(payload, f);
  writeFileSync(f, readFileSync(f, "utf8") + "!");
  await assert.rejects(verifyFile(keyA, f, sig), /does not match its signature/);
});

test("a changed trusted comment is refused", async () => {
  const lines = Buffer.from(sig.trim(), "base64").toString("utf8").split("\n");
  lines[2] = lines[2].replace("payload.txt", "other.txt");
  const forged = Buffer.from(lines.join("\n"), "utf8").toString("base64");
  await assert.rejects(verifyFile(keyA, payload, forged), /trusted comment was changed/);
});

test("garbage is refused with a readable reason", async () => {
  assert.throws(() => parsePublicKey(""), /not base64/);
  assert.throws(() => parsePublicKey(Buffer.from("hello").toString("base64")), /not a minisign/);
  assert.throws(() => parseSignature(keyA), /wrong length/);
});

test("latest.json must point at this release's files, with the tag's version", () => {
  const sigText = sig.trim();
  const good = {
    version: "0.2.0",
    platforms: {
      "windows-x86_64": { signature: sigText, url: "https://github.com/Lohit-Swarna/lumi/releases/download/v0.2.0/Lumi_0.2.0_x64-setup.exe" },
      "darwin-aarch64": { signature: sigText, url: "https://github.com/Lohit-Swarna/lumi/releases/download/v0.2.0/Lumi_aarch64.app.tar.gz" },
    },
  };
  assert.deepEqual(checkLatestJson(good, { version: "0.2.0", repo: "Lohit-Swarna/lumi" }), []);
  const bad = structuredClone(good);
  bad.version = "0.1.0";
  bad.platforms["linux-x86_64"] = { signature: "", url: "https://example.com/Lumi.AppImage" };
  const problems = checkLatestJson(bad, { version: "0.2.0", repo: "Lohit-Swarna/lumi" });
  assert.equal(problems.length, 3, problems.join("\n"));
  assert.deepEqual(checkLatestJson({ version: "0.2.0", platforms: {} }, { version: "0.2.0", repo: "a/b" }), ["no platforms"]);
});

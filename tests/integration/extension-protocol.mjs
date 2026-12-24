/**
 * Wire-level contract test: speaks the Chrome extension's stream protocol (docs/architecture/interfaces.md)
 * to a REAL running backend. Usage: node tests/integration/extension-protocol.mjs [http://127.0.0.1:8000] [token]
 * Needs espeak-ng and ffmpeg for the speech audio. Exits non-zero on failure.
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../apps/extension/package.json", import.meta.url));
const WebSocket = require("ws");

const BASE = process.argv[2] ?? "http://127.0.0.1:8000";
const TOKEN = process.argv[3] ?? "";
const auth = TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};
const fail = (m) => { console.error("FAIL:", m); process.exit(1); };
const ok = (m) => console.log("ok -", m);

function speechPcm(text) {
  const wav = execFileSync("espeak-ng", ["-v", "en-us", "--stdout", text]);
  return execFileSync("ffmpeg", ["-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], { input: wav });
}

const res = await fetch(`${BASE}/api/extension/sessions`, {
  method: "POST", headers: { "Content-Type": "application/json", ...auth },
  body: JSON.stringify({ meeting_url: "https://meet.google.com/abc-defg-hij", title: "Contract test", response_policy: "suggest", voice_replies: true }),
});
if (res.status !== 201 && res.status !== 200) fail(`session POST ${res.status} ${await res.text()}`);
const meeting = await res.json();
if (meeting.mode !== "extension" || meeting.platform !== "google_meet") fail("bad meeting " + JSON.stringify(meeting));
ok(`session ${meeting.id} created (mode=${meeting.mode}, policy=${meeting.response_policy})`);

const wsUrl = BASE.replace(/^http/, "ws") + `/api/extension/sessions/${meeting.id}/stream${TOKEN ? `?token=${TOKEN}` : ""}`;
const ws = new WebSocket(wsUrl);
const events = [];
const waiters = [];
ws.on("message", (raw) => {
  const e = JSON.parse(raw.toString());
  events.push(e);
  for (const w of [...waiters]) if (w.pred(e)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(e); }
});
const waitFor = (pred, what, ms = 20000) => {
  const hit = events.find(pred);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const w = { pred, resolve };
    waiters.push(w);
    setTimeout(() => reject(new Error(`timeout waiting for ${what}`)), ms);
  });
};
await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
ok("stream socket open");

// 1. real speech audio as PCM16 16 kHz frames of 250 ms
const pcm = Buffer.concat([Buffer.alloc(16000), speechPcm("Good morning everyone, the launch moves to Friday."), Buffer.alloc(48000)]);
for (let i = 0; i < pcm.length; i += 8000) { ws.send(pcm.subarray(i, i + 8000)); await new Promise((r) => setTimeout(r, 20)); }
const heard = await waitFor((e) => e.type === "activity" && ["listening", "transcription"].includes(e.data.agent), "listening/transcription activity").catch((e) => fail(e.message));
ok(`audio reached the pipeline: ${heard.data.agent} ${heard.data.action}`);

// 2. a chat question -> suggestion (policy "suggest")
ws.send(JSON.stringify({ type: "participants", names: ["Priya", "Sam"] }));
ws.send(JSON.stringify({ type: "chat", sender: "Priya", text: "@Lumi what is the capital of France?" }));
await waitFor((e) => e.type === "segment" && e.data.source === "chat", "chat segment").catch((e) => fail(e.message));
ok("chat line stored as a segment");
// v3: a web search asked for from the call waits for the owner's OK (tools.web_search "ask", the default)
const first = await waitFor((e) => e.type === "suggestion" || e.type === "tool_approval", "suggestion or tool approval").catch((e) => fail(e.message));
if (first.type === "tool_approval") {
  const r = await fetch(`${BASE}/api/meetings/${meeting.id}/tool-approvals/${first.data.id}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...auth }, body: JSON.stringify({ decision: "once" }) });
  if (!r.ok) fail(`tool approval decision ${r.status} ${await r.text()}`);
  ok(`web search approved once by the owner (approval ${first.data.id})`);
}
const sug = await waitFor((e) => e.type === "suggestion", "suggestion").catch((e) => fail(e.message));
if (sug.data.status !== "suggested") fail("suggestion status " + sug.data.status);
if (events.some((e) => e.type === "send_chat")) fail("posted before approval");
ok(`suggestion #${sug.data.id} waits for approval: "${sug.data.answer.slice(0, 60)}"`);

// 3. approve -> send_chat + speak commands
ws.send(JSON.stringify({ type: "approve", interaction_id: sug.data.id, chat: true, voice: true }));
const cmd = await waitFor((e) => e.type === "send_chat", "send_chat").catch((e) => fail(e.message));
ok(`send_chat command: "${cmd.data.text.slice(0, 50)}..."`);
ws.send(JSON.stringify({ type: "chat_sent", text: cmd.data.text }));
const sp = await waitFor((e) => e.type === "speak", "speak").catch((e) => fail(e.message));
const wavBytes = Buffer.from(sp.data.wav_b64, "base64");
if (wavBytes.subarray(0, 4).toString() !== "RIFF") fail("speak is not a WAV");
ok(`speak command with ${wavBytes.length} bytes of WAV`);

// 4. ask from the extension, and the participants list
ws.send(JSON.stringify({ type: "ask", question: "What did Priya ask about?" }));
await waitFor((e) => e.type === "interaction" && e.data.channel === "extension", "extension ask interaction").catch((e) => fail(e.message));
ok("question typed in the extension answered");
const detail = await (await fetch(`${BASE}/api/meetings/${meeting.id}`, { headers: auth })).json();
if (!(detail.meeting.participants ?? []).includes("Priya")) fail("participants not stored");
ok("participants stored");

// 5. stop -> ended + summary
ws.send(JSON.stringify({ type: "stop" }));
await waitFor((e) => e.type === "summary", "summary", 30000).catch((e) => fail(e.message));
await waitFor((e) => e.type === "status" && e.data.status === "ended", "ended status", 30000).catch((e) => fail(e.message));
ok("stop -> summary + ended");
const acts = await (await fetch(`${BASE}/api/activity?meeting_id=${meeting.id}`, { headers: auth })).json();
ok(`activity log has ${acts.length} entries from agents: ${[...new Set(acts.map((a) => a.agent))].join(", ")}`);
ws.close();
console.log("PASS extension protocol against the real backend");
process.exit(0);

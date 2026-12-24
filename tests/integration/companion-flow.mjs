/**
 * Desktop-companion contract test against a REAL backend: permission levels, "Can I join in?" detection,
 * respond -> local listening session -> PCM stream -> notes. Usage: node tests/integration/companion-flow.mjs [base]
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../apps/extension/package.json", import.meta.url));
const WebSocket = require("ws");
const BASE = process.argv[2] ?? "http://127.0.0.1:8000";
const fail = (m) => { console.error("FAIL:", m); process.exit(1); };
const ok = (m) => console.log("ok -", m);
const api = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) fail(`${method} ${path} -> ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
};
const setPolicy = (companion) => api("PUT", "/api/settings", { companion });

// live events
const events = [];
const ws = new WebSocket(BASE.replace(/^http/, "ws") + "/api/ws?meeting=*");
ws.on("message", (raw) => events.push(JSON.parse(raw.toString())));
await new Promise((r) => ws.once("open", r));
const waitEvent = async (pred, what, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const e = events.find(pred); if (e) return e; await new Promise((r) => setTimeout(r, 100)); }
  fail("timeout waiting for " + what);
};

// 1. default policy: always ask
const s0 = await api("GET", "/api/settings");
if (s0.assistant.bot_name !== "Lumi") fail("default bot name is " + s0.assistant.bot_name);
await setPolicy({ join_policy: "ask", apps: { zoom: "inherit", teams: "inherit", google_meet: "inherit" }, snooze_until: null });
const d1 = await api("POST", "/api/companion/detections", { source: "desktop", app: "zoom", title: "Weekly sync" });
if (d1.decision !== "ask") fail("ask policy gave " + d1.decision);
await waitEvent((e) => e.type === "meeting_detected" && e.data.id === d1.id, "meeting_detected event");
ok(`"ask": Lumi asks "Can I join in?" (detection ${d1.id}, event broadcast)`);
const dup = await api("POST", "/api/companion/detections", { source: "desktop", app: "zoom", title: "Weekly sync" });
if (dup.id !== d1.id) fail("duplicate detection not merged");
ok("same meeting reported twice -> one prompt");

// 2. per-app rules and other levels
await setPolicy({ join_policy: "ask", apps: { teams: "never" } });
const d2 = await api("POST", "/api/companion/detections", { source: "desktop", app: "teams", title: "Board" });
if (d2.decision !== "ignore") fail("teams never gave " + d2.decision);
await setPolicy({ join_policy: "quiet", apps: { teams: "inherit" } });
const d3 = await api("POST", "/api/companion/detections", { source: "extension", app: "google_meet", url: "https://meet.google.com/abc-defg-hij", title: "Design review" });
if (d3.decision !== "quiet") fail("quiet gave " + d3.decision);
// v3: join_mode "auto" (default) joins a Google Meet / Teams link as the visible participant by itself
const s0mode = s0.companion.join_mode;
if (s0mode === "auto" && (d3.status !== "joined" || d3.mode !== "participant_bot")) fail("auto join mode with a Meet link gave " + JSON.stringify(d3));
if (d3.meeting_id) await fetch(`${BASE}/api/meetings/${d3.meeting_id}/stop`, { method: "POST" }); // no real call to stay in
await setPolicy({ join_policy: "auto" });
const d4 = await api("POST", "/api/companion/detections", { source: "desktop", app: "webex", title: "Vendor call" });
if (d4.decision !== "join") fail("auto gave " + d4.decision);
await setPolicy({ join_policy: "never" });
const d5 = await api("POST", "/api/companion/detections", { source: "desktop", app: "slack", title: "Huddle" });
if (d5.decision !== "ignore") fail("never gave " + d5.decision);
await setPolicy({ join_policy: "ask", snooze_until: new Date(Date.now() + 3600e3).toISOString() });
const d6 = await api("POST", "/api/companion/detections", { source: "desktop", app: "other", title: "Paused test" });
if (d6.decision !== "ignore") fail("snooze gave " + d6.decision);
await setPolicy({ join_policy: "ask", snooze_until: null });
ok("per-app never, join quietly, join without asking, never join and pause all decide correctly");

// 3. user presses Join on the "Can I join in?" bubble -> local listening session
const res = await api("POST", `/api/companion/detections/${d1.id}/respond`, { action: "join", mode: "listen_local" });
if (!res.meeting || res.meeting.mode !== "local" || !res.stream_url) fail("respond gave " + JSON.stringify(res));
ok(`Join -> local session ${res.meeting.id} (policy ${res.meeting.response_policy}), stream ${res.stream_url}`);
const stream = new WebSocket(BASE.replace(/^http/, "ws") + res.stream_url);
const sev = [];
stream.on("message", (raw) => sev.push(JSON.parse(raw.toString())));
await new Promise((r, j) => { stream.once("open", r); stream.once("error", j); });
const wav = execFileSync("espeak-ng", ["-v", "en-us", "--stdout", "Hey Lumi, let's move the launch to Friday."]);
const pcm = Buffer.concat([Buffer.alloc(16000), execFileSync("ffmpeg", ["-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], { input: wav }), Buffer.alloc(48000)]);
for (let i = 0; i < pcm.length; i += 8000) { stream.send(pcm.subarray(i, i + 8000)); await new Promise((r) => setTimeout(r, 15)); }
const end = Date.now() + 15000;
while (Date.now() < end && !sev.some((e) => e.type === "activity" && e.data.agent === "listening")) await new Promise((r) => setTimeout(r, 100));
if (!sev.some((e) => e.type === "activity" && e.data.agent === "listening")) fail("speech from this computer did not reach the pipeline");
ok("speech captured on this computer reached the listening agent");
stream.send(JSON.stringify({ type: "ask", question: "What did we decide?" }));
const t2 = Date.now() + 15000;
while (Date.now() < t2 && !sev.some((e) => e.type === "interaction")) await new Promise((r) => setTimeout(r, 100));
if (!sev.some((e) => e.type === "interaction")) fail("ask in local session not answered");
if (sev.some((e) => e.type === "send_chat")) fail("local session posted into the meeting");
ok("question answered privately; nothing posted into the meeting");
stream.send(JSON.stringify({ type: "stop" }));
const t3 = Date.now() + 30000;
while (Date.now() < t3 && !sev.some((e) => e.type === "summary")) await new Promise((r) => setTimeout(r, 200));
if (!sev.some((e) => e.type === "summary")) fail("no summary after stop");
ok("Leave -> notes and summary written");

// 4. Not now / always-never rules from the bubble
const d7 = await api("POST", "/api/companion/detections", { source: "desktop", app: "google_meet", url: "https://meet.google.com/xyz-abcd-efg", title: "1:1" });
await api("POST", `/api/companion/detections/${d7.id}/respond`, { action: "never_app" });
const s1 = await api("GET", "/api/settings");
if (s1.companion.apps.google_meet !== "never") fail("never_app did not save the rule");
ok('"Never join Google Meet calls" saved as a per-app rule');
const setup = await api("GET", "/api/setup/status");
ok(`setup status answers (${setup.components.length} components, ready=${setup.ready})`);
console.log("PASS companion flow against the real backend");
process.exit(0);

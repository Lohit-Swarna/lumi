/**
 * v4 engine-intelligence contract test against a REAL backend (docs/architecture/interfaces.md, "# v4",
 * "In-meeting intelligence"): owner vs guest tool approvals, the join notice, screen descriptions through
 * the extension screen endpoint, "stop listening", search across meetings, the recap email and the
 * fallback_local event of a bot that can't get in (the bundled mock meeting with ?auth=1).
 *
 * The meeting is driven through the extension stream protocol (chat + participants), so no microphone or
 * model is needed; the fallback check starts the real meeting bot (headless Chromium) in the mock meeting.
 * Start the API with stand-in models, e.g.:
 *   cd services/api && MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake MA_DATA_DIR=/tmp/lumi-v4 \
 *     MA_BROWSER_EXECUTABLE=/opt/chromium/chromium ../../.venv/bin/uvicorn app.main:app --port 8000
 * Usage: node tests/integration/v4-flow.mjs [http://127.0.0.1:8000] [token]
 * Owner/guest checks need the account endpoint (PUT /api/account, accounts workstream); without it they
 * run in "nobody signed in" mode and say so. Settings it changes are restored at the end.
 */
import { createRequire } from "node:module";
const require = createRequire(new URL("../../apps/extension/package.json", import.meta.url));
const WebSocket = require("ws");

const BASE = process.argv[2] ?? "http://127.0.0.1:8000";
const TOKEN = process.argv[3] ?? "";
const auth = TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};
const q = TOKEN ? `token=${encodeURIComponent(TOKEN)}` : "";
let restore = null;
const fail = async (m) => {
  console.error("FAIL:", m);
  if (restore) await restore().catch(() => {});
  process.exit(1);
};
const ok = (m) => console.log("ok -", m);
const note = (m) => console.log("note -", m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...auth, ...headers },
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)) });
  const t = await r.text();
  let parsed = null;
  try { parsed = t ? JSON.parse(t) : null; } catch { parsed = t; }
  return { status: r.status, body: parsed };
};
const api = async (method, path, body, expect = [200, 201, 202, 204]) => {
  const r = await call(method, path, body);
  if (!expect.includes(r.status)) await fail(`${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const until = async (pred, what, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await pred();
    if (v) return v;
    await sleep(100);
  }
  await fail("timeout waiting for " + what);
};

// a 1x1 PNG
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// ---------------------------------------------------------------- 0. settings and the owner
const original = await api("GET", "/api/settings");
if (!original.memory || original.memory.cross_meeting !== true) await fail("settings lack memory.cross_meeting (default true)");
for (const t of ["create_doc", "create_board", "share_recap"]) if (!(t in original.tools)) await fail(`tools lacks ${t}`);
let signedIn = false;
restore = async () => {
  await call("PUT", "/api/settings", { tools: original.tools });
  if (signedIn) await call("DELETE", "/api/account");
};
await api("PUT", "/api/settings", { tools: { web_search: "ask", approval_timeout_s: 60, create_doc: "ask", create_board: "ask", share_recap: "ask" } });
const acct = await call("PUT", "/api/account", { provider: "google", sub: "v4-flow-test", email: "lohitt@example.com", name: "Lohitt Kumar", picture: "", calendar: null });
signedIn = acct.status === 200;
if (signedIn) ok("signed in as Lohitt Kumar (PUT /api/account)");
else note(`PUT /api/account -> ${acct.status}: running the "nobody signed in" (v3) checks only`);

// global events (fallback_local etc.)
const allEvents = [];
const wsAll = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/ws?meeting=*${q ? "&" + q : ""}`);
wsAll.on("message", (raw) => allEvents.push(JSON.parse(raw.toString())));
await new Promise((r, j) => { wsAll.once("open", r); wsAll.once("error", j); });

// ---------------------------------------------------------------- 1. a meeting through the extension stream
const meeting = await api("POST", "/api/extension/sessions", { meeting_url: "https://meet.google.com/abc-defg-hij", title: "Lisbon offsite (v4 test)", response_policy: "auto", chat_replies: true });
const MID = meeting.id;
const events = [];
const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/extension/sessions/${MID}/stream${q ? "?" + q : ""}`);
ws.on("message", (raw) => events.push(JSON.parse(raw.toString())));
await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
const send = (o) => ws.send(JSON.stringify(o));
const chat = (sender, text) => send({ type: "chat", sender, text });
const sent = () => events.filter((e) => e.type === "send_chat").map((e) => e.data.text);
const event = (pred, what, ms) => until(() => events.find(pred), what, ms);
const notice = await until(() => sent().find((t) => t.includes("AI assistant")), "the join notice");
for (const must of ["taking notes", "no audio is saved", "stop listening", "@Lumi"]) if (!notice.includes(must)) await fail(`join notice lacks "${must}": ${notice}`);
if (signedIn && !notice.includes("taking notes for Lohitt Kumar")) await fail(`join notice doesn't name the owner: ${notice}`);
ok(`join notice: ${notice.split(".")[0]}.`);
send({ type: "participants", names: ["Priya", "Lohitt Kumar"] });
chat("Priya", "Lisbon venue looks best, let's book it in May.");
chat("Lohitt Kumar", "I'll call the Lisbon venue by Friday.");

// ---------------------------------------------------------------- 2. owner vs guest
const approvals = () => call("GET", `/api/meetings/${MID}/tool-approvals`).then((r) => r.body || []);
if (signedIn) {
  chat("Lohitt Kumar", "@Lumi what is the capital of France?");
  const it = await event((e) => e.type === "interaction" && e.data.asked_by === "Lohitt Kumar", "the owner's answer");
  if ((await approvals()).length) await fail("the owner's question waited for an approval");
  ok(`owner's question answered without a prompt (used_search=${it.data.used_search})`);

  chat("Priya", "@Lumi who is the mayor of Paris?");
  const g = await event((e) => e.type === "interaction" && e.data.asked_by === "Priya", "the guest's answer");
  if (g.data.used_search) await fail("a guest's question searched the web");
  if ((await approvals()).length) await fail("a guest's question opened an approval");
  ok("guest's question answered from the meeting, without the web and without a prompt");

  chat("Priya", "/doc draft a plan for the offsite");
  const req = await event((e) => e.type === "tool_approval" && e.data.tool === "create_doc", "a create_doc approval");
  if (req.data.asker !== "Priya") await fail("approval lacks the asker");
  await api("POST", `/api/meetings/${MID}/tool-approvals/${req.data.id}`, { decision: "once" });
  await event((e) => e.type === "tool_approval_resolved" && e.data.id === req.data.id && e.data.decision === "once", "the resolution");
  await event((e) => e.type === "artifact" && e.data.artifact.status === "ready", "the guest's doc after the OK", 20000);
  ok("guest's doc waited for the owner's OK (tool create_doc), then was drafted");

  chat("Priya", "/recap");
  const rq = await event((e) => e.type === "tool_approval" && e.data.tool === "share_recap", "a share_recap approval");
  await api("POST", `/api/meetings/${MID}/tool-approvals/${rq.data.id}`, { decision: "deny" });
  await until(() => sent().find((t) => t.includes("didn't OK sharing a recap")), "the declined line");
  ok("guest's recap post denied by the owner: Lumi says so and posts no recap");
} else {
  chat("Priya", "/doc draft a plan for the offsite");
  await event((e) => e.type === "artifact" && e.data.artifact.status === "ready", "the doc", 20000);
  ok("no account: a doc from the call is drafted without a prompt (v3 behaviour)");
}

// ---------------------------------------------------------------- 3. screen description via the extension endpoint
const bad = await call("POST", `/api/meetings/${MID}/screen`, { image_b64: "aGVsbG8=" });
if (bad.status !== 415) await fail(`non-image screen upload -> ${bad.status}`);
await api("POST", `/api/meetings/${MID}/screen`, { image_b64: PNG_B64 });
chat("Lohitt Kumar", "/screen");
const desc = await event((e) => e.type === "screen_description", "a screen description", 20000);
const screenSeg = await event((e) => e.type === "segment" && e.data.source === "screen", "the screen segment");
await until(() => sent().find((t) => t === desc.data.text), "the description in the chat");
ok(`screen described (${screenSeg.data.speaker}): "${desc.data.text.slice(0, 60)}…"`);
// no fresh picture: the server asks the client for one
chat("Priya", "@Lumi what's on the screen?");
const cap = await event((e) => e.type === "capture_screen", "a capture_screen command", 20000);
await api("POST", `/api/meetings/${MID}/screen`, { image_b64: "data:image/png;base64," + PNG_B64 });
await until(() => events.filter((e) => e.type === "screen_description").length >= 2, "the second description");
ok(`capture_screen requested (${cap.data.request_id}) and answered with a fresh picture`);

// ---------------------------------------------------------------- 4. stop listening
chat("Sam", "/stop");
const st = await event((e) => e.type === "stopped_listening", "stopped_listening");
if (st.data.by !== "Sam") await fail("stopped_listening lacks who asked");
await until(() => sent().includes("I've stopped listening."), "the stop line");
await event((e) => e.type === "status" && e.data.status === "ended", "the meeting to end", 30000);
ok("\"/stop\" from a participant: Lumi said it stopped, the session ended");
ws.close();

// ---------------------------------------------------------------- 5. search across meetings + recap email
const found = await api("GET", `/api/search?q=${encodeURIComponent("Lisbon venue")}&limit=20`);
const mine = found.results.filter((r) => r.meeting_id === MID);
if (!mine.length) await fail(`search found nothing in this meeting: ${JSON.stringify(found).slice(0, 300)}`);
for (const k of ["meeting_id", "title", "date", "kind", "offset_s", "snippet"]) if (!(k in mine[0])) await fail(`search result lacks ${k}`);
ok(`search: ${found.results.length} result(s), kinds ${[...new Set(mine.map((r) => r.kind))].join(", ")}`);
const mail = await api("GET", `/api/meetings/${MID}/recap-email`);
if (!Array.isArray(mail.to) || !mail.subject.startsWith("Recap:") || !mail.body) await fail("recap email shape");
if (!mail.compose.gmail.startsWith("https://mail.google.com/mail/?view=cm&fs=1&to=")) await fail("gmail link");
if (!mail.compose.outlook.startsWith("https://outlook.office.com/mail/deeplink/compose?to=")) await fail("outlook link");
if (!mail.compose.mailto.startsWith("mailto:")) await fail("mailto link");
if (new URL(mail.compose.gmail).searchParams.get("su") !== mail.subject) await fail("gmail subject encoding");
ok(`recap email: "${mail.subject}", to [${mail.to.join(", ")}], three compose links (Lumi never sends mail)`);

// ---------------------------------------------------------------- 6. fallback_local when the bot can't get in
const bot = await call("POST", "/api/meetings", { url: `${BASE}/mock/meet/v4-auth?auth=1`, platform: "mock_meet" });
if (bot.status !== 201) {
  note(`bot meeting not started (${bot.status}); skipping the fallback check`);
} else {
  const fb = await until(() => allEvents.find((e) => e.type === "fallback_local" && e.meeting_id === bot.body.id), "fallback_local", 60000);
  if (fb.data.meeting_id !== bot.body.id || !fb.data.reason) await fail("fallback_local shape");
  ok(`bot needed a signed-in account: fallback_local {reason: ${fb.data.reason}}`);
  const denied = await api("POST", "/api/meetings", { url: `${BASE}/mock/meet/v4-deny?deny=1`, platform: "mock_meet" });
  const end = await until(async () => {
    const m = (await call("GET", `/api/meetings/${denied.id}`)).body.meeting;
    return ["ended", "failed"].includes(m.status) && m;
  }, "the declined meeting to end", 60000);
  if (end.status !== "ended") await fail(`declined join -> ${end.status}`);
  if (allEvents.find((e) => e.type === "fallback_local" && e.meeting_id === denied.id)) await fail("fallback after a declined join");
  ok(`host declined: meeting ended ("${end.status_detail}"), no fallback`);
}
wsAll.close();
await restore();
console.log("v4 flow: all checks passed");
process.exit(0);

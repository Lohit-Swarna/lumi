/**
 * v3 "work like Claude Meetings" contract test against a REAL backend (docs/architecture/interfaces.md, "# v3"):
 * defaults, the join notice, editable notes (lock/unlock), live action items kept through Lumi's refreshes,
 * recap, a doc built from the conversation (create -> ready -> edit -> version conflict), tool approval
 * (request -> decision), outside guests in notes_only mode, asking past meetings with citations, and the
 * per-event calendar choice (served from a local calendar file).
 *
 * The meeting is driven through the extension stream protocol (chat + participants), so no browser,
 * microphone or model is needed. Start the API with stand-in models, e.g.:
 *   cd services/api && MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake MA_DATA_DIR=/tmp/lumi-int \
 *     ../../.venv/bin/uvicorn app.main:app --port 8000
 * Usage: node tests/integration/meetings-parity.mjs [http://127.0.0.1:8000] [token]
 * Settings it changes are restored at the end.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../apps/extension/package.json", import.meta.url));
const WebSocket = require("ws");

const BASE = process.argv[2] ?? "http://127.0.0.1:8000";
const TOKEN = process.argv[3] ?? "";
const auth = TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};
const q = TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : "";
let restore = null;
const fail = async (m) => {
  console.error("FAIL:", m);
  if (restore) await restore().catch(() => {});
  process.exit(1);
};
const ok = (m) => console.log("ok -", m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...auth }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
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

// ---------------------------------------------------------------- 0. defaults (before this script changes anything)
const original = await api("GET", "/api/settings");
restore = async () => {
  await call("PUT", "/api/settings", { tools: original.tools, guests: original.guests,
    companion: { calendar_ics_urls: original.companion.calendar_ics_urls } });
};
if (original.tools?.web_search === undefined || original.guests?.mode === undefined) await fail("settings lack the tools/guests sections");
ok(`settings: voice_replies=${original.assistant.voice_replies}, join_mode=${original.companion.join_mode}, web_search=${original.tools.web_search}, guests=${original.guests.mode}`);
await api("PUT", "/api/settings", { tools: { web_search: "ask", approval_timeout_s: 60 }, guests: { mode: "notes_only", team_names: [], team_domains: [] } });

// ---------------------------------------------------------------- 1. a meeting, driven through the extension stream
const meeting = await api("POST", "/api/extension/sessions", { meeting_url: "https://meet.google.com/abc-defg-hij", title: "Offsite planning (parity test)", response_policy: "auto", chat_replies: true });
const MID = meeting.id;
for (const k of ["notes", "notes_locked", "action_items", "guests", "guest_mode", "tool_grants", "summary"]) if (!(k in meeting)) await fail(`meeting lacks ${k}`);
if (meeting.voice_replies !== false) await fail("extension sessions answer in writing");
const events = [];
const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/extension/sessions/${MID}/stream${q}`);
ws.on("message", (raw) => events.push(JSON.parse(raw.toString())));
await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
const chat = (sender, text) => ws.send(JSON.stringify({ type: "chat", sender, text }));
const sent = () => events.filter((e) => e.type === "send_chat").map((e) => e.data.text);
const event = (pred, what, ms) => until(() => events.find(pred), what, ms);
const notice = await until(() => sent().find((t) => t.includes("AI assistant")), "the join notice");
for (const must of ["transcript and notes", "no audio is saved", "@Lumi", "/recap", "/doc", "/board"]) if (!notice.includes(must)) await fail(`join notice lacks "${must}": ${notice}`);
ok("join notice: an AI assistant, keeps a transcript and notes, saves no audio, how to ask");

chat("Priya", "Lisbon or Porto for the offsite?");
chat("Sam", "We decided on three days in March.");
chat("Priya", "I'll send the venue shortlist by Friday.");
chat("Sam", "We need to book flights before next week.");
await sleep(500);

// ---------------------------------------------------------------- 2. notes, action items, recap
let r = await api("POST", `/api/meetings/${MID}/recap`, { post: false });
if (!r.text.startsWith("Recap so far") || r.posted !== false) await fail("recap: " + JSON.stringify(r));
let m = (await api("GET", `/api/meetings/${MID}`)).meeting;
if (!m.notes) await fail("no notes after the recap");
const shortlist = m.action_items.find((i) => /venue shortlist/i.test(i.text));
if (!shortlist || shortlist.source !== "lumi") await fail("live action items: " + JSON.stringify(m.action_items));
ok(`live notes (${m.notes.length} chars) and ${m.action_items.length} action item(s) from the conversation`);

await api("PUT", `/api/meetings/${MID}/notes`, { notes: "# Our notes\n- Lisbon, three days in March" });
await event((e) => e.type === "notes" && e.data.locked === true, "notes event with locked");
const edited = { ...shortlist, text: "Send the venue shortlist to the team", done: true };
const kept = (await api("PUT", `/api/meetings/${MID}/action-items`, { items: [edited, { text: "Call the caterer", owner: "Me" }] })).items;
if (!kept[0].edited || kept[0].source !== "lumi" || kept[1].source !== "you") await fail("action items edit: " + JSON.stringify(kept));
await event((e) => e.type === "action_items", "action_items event");
chat("Priya", "I'll send the venue shortlist by Friday.");
chat("Alex", "I will reserve the bus on Monday.");
await sleep(400);
r = await api("POST", `/api/meetings/${MID}/recap`, { post: false }); // refreshes notes (unless locked) and action items
m = (await api("GET", `/api/meetings/${MID}`)).meeting;
if (m.notes !== "# Our notes\n- Lisbon, three days in March" || !m.notes_locked) await fail("locked notes were rewritten: " + m.notes);
const again = m.action_items.find((i) => i.id === kept[0].id);
if (!again || again.text !== edited.text || again.done !== true) await fail("an edited item changed: " + JSON.stringify(m.action_items));
if (m.action_items.filter((i) => /venue shortlist/i.test(i.text)).length !== 1) await fail("duplicate action item: " + JSON.stringify(m.action_items));
if (!m.action_items.some((i) => /reserve the bus/i.test(i.text))) await fail("new action item not added: " + JSON.stringify(m.action_items));
if (!r.text.includes("Reserve the bus") || r.text.includes("Send the venue shortlist to the team")) await fail("recap action items: " + r.text);
ok("person's edits survive Lumi's refresh; locked notes stay; new items are added once; done items leave the recap");
await api("POST", `/api/meetings/${MID}/notes/unlock`);
if ((await api("GET", `/api/meetings/${MID}`)).meeting.notes_locked) await fail("unlock");
chat("Sam", "/summary");
await until(() => sent().find((t) => t.startsWith("Notes so far")), "notes posted from /summary");
chat("Sam", "/recap"); // drafts the follow-up email for the owner's apps; only a short line reaches the call
await until(() => sent().find((t) => t.includes("drafted the follow-up email") && t.includes("Nothing was sent")), "/recap drafted, not sent");
if (sent().some((t) => t.startsWith("Follow-up email draft"))) await fail("the follow-up email draft was posted in the call");
r = await api("POST", `/api/meetings/${MID}/recap`, { post: true });
if (!r.posted) await fail("dashboard recap not posted in auto mode");
ok("/summary and the dashboard button post into the call; /recap only drafts the email");

// ---------------------------------------------------------------- 3. a doc from the conversation
chat("Priya", "/doc draft a plan for the offsite");
const line = await until(() => sent().find((t) => t.startsWith("I started")), "the doc notice in chat");
if (line !== `I started "Plan for the offsite". It's on this meeting's page in Lumi.`) await fail("doc notice: " + line);
const created = await event((e) => e.type === "artifact" && e.data.artifact.status === "drafting", "artifact drafting event");
const AID = created.data.artifact.id;
await event((e) => e.type === "artifact" && e.data.artifact.id === AID && e.data.artifact.status === "ready", "artifact ready event");
let art = await api("GET", `/api/artifacts/${AID}`);
if (art.kind !== "doc" || !art.content.markdown.startsWith("# ")) await fail("doc: " + JSON.stringify(art));
const saved = await api("PUT", `/api/artifacts/${AID}`, { version: art.version, content: { markdown: art.content.markdown + "\n- Budget: 20k" } });
if (saved.version !== art.version + 1) await fail("version not bumped");
const conflict = await call("PUT", `/api/artifacts/${AID}`, { version: art.version, title: "Stale" });
if (conflict.status !== 409 || conflict.body.detail.current.version !== saved.version) await fail("no version conflict: " + JSON.stringify(conflict));
const board = await api("POST", `/api/meetings/${MID}/artifacts`, { kind: "whiteboard", request: "put our options on a whiteboard" });
await until(async () => (await api("GET", `/api/artifacts/${board.id}`)).status === "ready", "whiteboard ready");
art = await api("GET", `/api/artifacts/${board.id}`);
if (!art.content.notes.every((n) => n.x >= 0 && n.x <= 1200 && n.y >= 0 && n.y <= 800)) await fail("whiteboard layout");
const list = (await api("GET", `/api/meetings/${MID}/artifacts`)).artifacts;
if (list[0].id !== board.id || list.length !== 2) await fail("artifact list (newest first)");
ok(`doc "${saved.title}" drafted -> ready -> edited (v${saved.version}); stale save -> 409 with current; whiteboard with ${art.content.notes.length} note(s)`);

// ---------------------------------------------------------------- 4. tool approval
chat("Sam", "@Lumi what is the latest news about Lisbon?");
const req = await event((e) => e.type === "tool_approval", "tool_approval event");
if (req.data.tool !== "web_search" || !req.data.expires_at || req.data.channel !== "chat") await fail("approval: " + JSON.stringify(req.data));
await until(() => sent().includes("I'd need to search the web for that. Waiting for an OK."), "the approval line in chat");
const pending = await api("GET", `/api/meetings/${MID}/tool-approvals`);
if (pending.length !== 1 || pending[0].id !== req.data.id) await fail("pending approvals: " + JSON.stringify(pending));
const dec = await api("POST", `/api/meetings/${MID}/tool-approvals/${req.data.id}`, { decision: "deny" });
if (dec.approval.status !== "deny") await fail("decision: " + JSON.stringify(dec));
await event((e) => e.type === "tool_approval_resolved" && e.data.id === req.data.id && e.data.decision === "deny", "tool_approval_resolved");
const answered = await event((e) => e.type === "interaction" && /latest news about Lisbon/.test(e.data.question), "the answer");
if (!answered.data.answer.startsWith("I didn't search the web") || answered.data.used_search) await fail("deny: " + answered.data.answer);
if ((await call("POST", `/api/meetings/${MID}/tool-approvals/${req.data.id}`, { decision: "once" })).status !== 409) await fail("decided twice");
ok("web search: Lumi asks first (event + chat line), the owner's deny -> answered without the web, said so");

// ---------------------------------------------------------------- 5. outside guests: notes only
await api("PUT", "/api/settings", { guests: { mode: "notes_only", team_names: ["Priya Shah", "Sam Lee"] } });
ws.send(JSON.stringify({ type: "participants", names: ["Priya Shah", "Sam Lee", "Alex Kim (Acme)"] }));
await event((e) => e.type === "status" && (e.data.guests ?? []).includes("Alex Kim (Acme)"), "status with guests");
const before = sent().length;
chat("Alex Kim (Acme)", "@Lumi is two plus two four?");
await event((e) => e.type === "interaction" && /two plus two/.test(e.data.question), "a private answer");
chat("Sam Lee", "/recap");
await sleep(800);
if ((await api("POST", `/api/meetings/${MID}/recap`, { post: true })).posted) await fail("recap posted with guests present");
if (sent().length !== before) await fail("posted into the call with guests present: " + sent().slice(before).join(" | "));
ok("outside guest in the call: answers and recaps go to the owner's apps only");

// ---------------------------------------------------------------- 6. end, then ask past meetings
ws.send(JSON.stringify({ type: "stop" }));
await event((e) => e.type === "status" && e.data.status === "ended", "meeting ended", 30000);
ws.close();
const ask = await api("POST", "/api/memory/ask", { question: "Who sends the venue shortlist?", meeting_ids: [MID] });
if (!ask.citations.length || ask.citations.some((c) => c.meeting_id !== MID) || !/\[\d\]/.test(ask.answer)) await fail("memory ask: " + JSON.stringify(ask));
for (const c of ask.citations) if (!ask.answer.includes(`[${c.index}]`)) await fail("uncited citation " + c.index);
const none = await api("POST", "/api/memory/ask", { question: "What is the capital of Mongolia?", meeting_ids: [MID] });
if (none.answer !== "I couldn't find that in your meetings." || none.citations.length) await fail("memory ask (nothing): " + JSON.stringify(none));
const all = await api("POST", "/api/memory/ask", { question: "When is the offsite?", days: 7 });
if (typeof all.searched_meetings !== "number" || all.searched_meetings < 1) await fail("memory ask across meetings: " + JSON.stringify(all));
ok(`ask your meetings: "${ask.answer}" (${ask.citations.length} citation(s)); nothing relevant -> "I couldn't find that"`);

// ---------------------------------------------------------------- 7. calendar: per-event choice
const start = new Date(Date.now() + 60 * 60e3), end = new Date(start.getTime() + 30 * 60e3);
const ics = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const cal = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//lumi parity//EN", "BEGIN:VEVENT", "UID:parity@example.com",
  "SUMMARY:Partner sync", `DTSTART:${ics(start)}`, `DTEND:${ics(end)}`, "LOCATION:https://meet.google.com/xyz-abcd-efg",
  "ATTENDEE;CN=Priya:mailto:priya@acme.com", "ATTENDEE;CN=Alex:mailto:alex@partner.io", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const srv = createServer((_req, res) => { res.writeHead(200, { "Content-Type": "text/calendar" }); res.end(cal); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
await api("PUT", "/api/settings", { guests: { team_domains: ["acme.com"] }, companion: { calendar_ics_urls: [`http://127.0.0.1:${srv.address().port}/cal.ics`] } });
const st = await api("POST", "/api/companion/calendar/refresh");
const ev = (st.upcoming ?? []).find((e) => e.title === "Partner sync");
if (!ev || !ev.key || !ev.attendees.includes("alex@partner.io") || ev.has_guests !== true || ev.lumi !== "auto") await fail("calendar event: " + JSON.stringify(st));
const chosen = await api("PUT", `/api/companion/calendar/events/${ev.key}`, { lumi: "skip" });
if (chosen.lumi !== "skip" || (await api("GET", "/api/settings")).companion.event_choices[ev.key] !== "skip") await fail("choice not stored");
if ((await api("GET", "/api/companion/calendar")).upcoming.find((e) => e.key === ev.key).lumi !== "skip") await fail("choice not shown");
if ((await call("PUT", `/api/companion/calendar/events/${ev.key}`, { lumi: "sometimes" })).status !== 422) await fail("bad choice accepted");
await api("PUT", `/api/companion/calendar/events/${ev.key}`, { lumi: "auto" });
if (ev.key in (await api("GET", "/api/settings")).companion.event_choices) await fail("auto did not clear the choice");
srv.close();
ok(`calendar: "${ev.title}" has key, attendees, has_guests=true; per-event choice skip -> stored -> auto clears it`);

await restore();
console.log("PASS meetings parity (v3) against the real backend");
process.exit(0);

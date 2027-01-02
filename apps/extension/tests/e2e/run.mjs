// Integration test of the built test extension (dist-test) against a fake backend, in real Chromium.
//
// The only Chromium here is chrome-headless-shell, which cannot load unpacked extensions, so each
// extension context runs as a page under a fake chrome.* runtime (tests/e2e/harness). Everything else is
// real: the bundled service worker, offscreen document (AudioWorklet + WebSocket), content script,
// side panel and popup code, the Meet mock page, and a WebSocket/HTTP server speaking the contract.
// Not covered: chrome.tabCapture itself (the test build feeds a synthetic tone instead) and real Meet.
//
//   npm run test:e2e        (builds dist-test first)
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { Hub, serveExtension } from "./harness/hub.mjs";
import { startFakeBackend } from "./fakeBackend.mjs";
import { CHROMIUM } from "./launch.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const shots = resolve(root, "screenshots");
mkdirSync(shots, { recursive: true });

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`  ok   ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log(`  FAIL ${name}\n       ${e.stack?.split("\n").slice(0, 3).join("\n       ")}`);
    throw e;
  }
}

async function until(fn, { timeout = 8000, interval = 100, message = "condition" } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${message} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

function wavBase64(seconds = 0.3, rate = 16000) {
  const n = Math.round(seconds * rate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return buf.toString("base64");
}

const backend = await startFakeBackend();
const ext = await serveExtension(resolve(root, "dist-test"));
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const hub = new Hub(context, { base: ext.base });
await hub.init();
hub.storage.local.settings = { backendUrl: backend.url, botName: "Lumi", responsePolicy: "suggest", theme: "dark" };

const session = () => hub.storage.session.session ?? {};

// v4: people never see technical words (same list as src/shared/words.ts, read from there)
const TECH = (() => {
  const src = readFileSync(resolve(root, "src/shared/words.ts"), "utf8");
  const list = [...src.slice(src.indexOf("TECH_WORDS = ["), src.indexOf("] as const")).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (list.length < 10) throw new Error("could not read the word list");
  return new RegExp(`(?<![a-z0-9])(${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z0-9])`, "gi");
})();
let plainChecked = 0;
async function plainCheck(page, label) {
  // what people said, wrote or shared is the meeting's own content, not Lumi's wording
  const text = await page.evaluate(() => {
    const body = document.body.cloneNode(true);
    for (const el of body.querySelectorAll("[data-meeting-content], script, style")) el.remove();
    const attrs = [...body.querySelectorAll("*")].flatMap((n) => ["aria-label", "title", "alt", "placeholder"].map((a) => n.getAttribute(a) ?? ""));
    return [body.textContent, ...attrs].join("\n");
  });
  assert.deepEqual([...text.matchAll(TECH)].map((m) => m[0]), [], `${label}: technical words on screen`);
  plainChecked++;
}
const feed = () => hub.storage.session.feed ?? {};
const texts = (type) => backend.state.texts.filter((t) => t.type === type);

let meet, tabId, popup, panel;
console.log("Lumi extension integration test");
try {
  await step("service worker starts and registers its listeners", async () => {
    await hub.openServiceWorker();
  });

  await step("content script reports the Meet tab; call detected after joining", async () => {
    ({ page: meet, tabId } = await hub.openTab(`${backend.url}/abc-defg-hij`));
    await until(() => hub.storage.session.meetTabs?.[tabId], { message: "meet state" });
    assert.equal(hub.storage.session.meetTabs[tabId].inCall, false, "pre-join screen is not a call");
    await meet.fill('input[aria-label="Your name"]', "Alex");
    await meet.click("#ask");
    await meet.waitForSelector('button[aria-label="Leave call"]', { state: "visible", timeout: 8000 });
    await meet.evaluate(() => (document.title = "Meet - Quarterly planning"));
    await until(() => hub.storage.session.meetTabs?.[tabId]?.inCall, { message: "inCall" });
    const st = hub.storage.session.meetTabs[tabId];
    assert.equal(st.meetingCode, "abc-defg-hij");
    assert.equal(st.participantCount, 3);
    await until(() => hub.storage.session.meetTabs[tabId].title === "Quarterly planning", { message: "title" });
    assert.equal(hub.badges[tabId], "MEET", "badge shows Meet is active");
  });

  await step("popup shows Lumi + Meet status; Start requires the consent checkbox", async () => {
    popup = await hub.openExtPage(`popup.html?tabId=${tabId}&theme=dark`, "ext", { width: 360, height: 600 });
    await popup.getByText("Connected to your team's Lumi").waitFor();
    await popup.getByText("In call · abc-defg-hij").waitFor();
    const start = popup.getByRole("button", { name: "Start transcription" });
    assert.equal(await start.isDisabled(), true, "Start disabled before consent");
    await popup.screenshot({ path: resolve(shots, "popup-dark.png") });
    await meet.evaluate(() => window.mock.postChat("Alice", "message from before the session"));
    await popup.getByRole("checkbox").check();
    assert.equal(await start.isDisabled(), false, "Start enabled after the user ticks consent");
  });

  await step("Start from the popup surfaces a tab-capture failure and cleans up the backend session", async () => {
    // the harness has no chrome.tabCapture, which is exactly the "not invoked from the toolbar" failure path
    await popup.getByRole("button", { name: "Start transcription" }).click();
    await popup.getByText("Tab audio could not be captured").waitFor({ timeout: 8000 });
    assert.equal(session().status, "error");
    assert.equal(session().error.kind, "capture");
    await until(() => backend.state.requests.includes("POST /api/meetings/ext1/stop"), { message: "cleanup stop" });
    await popup.screenshot({ path: resolve(shots, "popup-capture-error-dark.png") });
  });

  await step("session starts (synthetic tab audio): POST body, WebSocket, 250 ms PCM16 frames", async () => {
    const reply = await hub.sw.evaluate((id) => self.__meetmindTest.startSession(id, false), tabId);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    const created = backend.state.sessions.at(-1);
    assert.deepEqual(created.body, {
      meeting_url: `${backend.url}/abc-defg-hij`,
      title: "Quarterly planning",
      bot_name: "Lumi",
      response_policy: "suggest",
      voice_replies: false,
      chat_replies: true,
    });
    await until(() => backend.state.connections >= 1, { message: "ws connection" });
    await until(() => backend.state.binaryBytes >= 24000, { timeout: 10000, message: "audio frames" });
    const sizes = backend.state.frameSizes;
    assert.ok(sizes.every((s) => s === 8000), `all frames are 250 ms (8000 bytes): ${[...new Set(sizes)]}`);
    assert.ok(backend.state.peak > 3000 && backend.state.peak < 32767, `PCM level plausible (peak ${backend.state.peak})`);
    await until(() => session().status === "live" && session().conn === "open", { message: "live+open" });
    assert.equal(hub.badges[tabId], "REC");
    assert.equal(hub.badges.global, "REC");
  });

  await step("recording pill is injected into the Meet page", async () => {
    await meet.waitForSelector("meetmind-indicator", { state: "attached" });
  });

  await step("chat from others is forwarded; history and own messages are not", async () => {
    await meet.evaluate(() => window.mock.postChat("Priya", "What was our Q3 revenue growth?"));
    await until(() => texts("chat").length >= 1, { message: "chat message" });
    assert.deepEqual(texts("chat"), [{ type: "chat", sender: "Priya", text: "What was our Q3 revenue growth?" }]);
    await until(() => texts("participants").length === 0 || true);
  });

  await step("server events render in the side panel (transcript, translation, research, suggestion)", async () => {
    backend.push({ type: "status", data: { ...backend.state.sessions.at(-1).meeting, title: "Quarterly planning" } });
    const segs = [
      { id: 1, speaker: "Priya", offset_s: 3, text: "Let's start with the numbers from last quarter.", source: "audio" },
      { id: 2, speaker: "Priya", offset_s: 7, text: "Revenue is up, churn looks stable.", source: "audio" },
      { id: 3, speaker: "Sam", offset_s: 12, text: "Do we know how that compares to the industry?", source: "audio", translation: "Sabemos como se compara con la industria?" },
      { id: 4, speaker: "Priya", offset_s: 15, text: "What was our Q3 revenue growth?", source: "chat" },
    ];
    for (const s of segs) backend.push({ type: "segment", data: { meeting_id: "ext2", language: "en", ...s } });
    for (const a of [
      { id: "a1", agent: "listening", action: "VAD segment", duration_ms: 12, status: "ok" },
      { id: "a2", agent: "intent", action: "question detected", duration_ms: 140, status: "ok" },
      { id: "a3", agent: "research", action: "web search: SaaS revenue growth Q3", duration_ms: 1240, status: "ok" },
    ])
      backend.push({ type: "activity", data: a });
    backend.push({ type: "thinking", data: { question: "How does 12% QoQ growth compare to SaaS benchmarks?", asker: "Sam", channel: "voice" } });
    backend.push({ type: "progress", data: { question: "How does 12% QoQ growth compare to SaaS benchmarks?", stage: "reading 3 pages" } });
    backend.push({
      type: "suggestion",
      data: {
        id: 12,
        question: "What was our Q3 revenue growth?",
        asked_by: "Priya",
        channel: "chat",
        answer: "Q3 revenue grew 12% quarter over quarter, to 4.2 M [1]. That is above the 7% median for SaaS companies of this size [2]. My take: the growth came mostly from the enterprise tier.",
        status: "suggested",
        sources: [
          { index: 1, title: "Q3 board update", url: "https://example.com/q3-board-update", domain: "example.com", score: 0.92 },
          { index: 2, title: "2026 SaaS benchmarks report", url: "https://example.org/saas-benchmarks", domain: "example.org", score: 0.81 },
        ],
        used_search: true,
        grounded: true,
        latency_ms: 2840,
      },
    });
    panel = await hub.openExtPage(`sidepanel.html?tabId=${tabId}&theme=dark`, "ext", { width: 400, height: 860 });
    await panel.getByText("Revenue is up, churn looks stable.").waitFor();
    await panel.getByText("Sabemos como se compara con la industria?").waitFor();
    await panel.getByText("Lumi is researching...").waitFor();
    await panel.getByRole("button", { name: "Post in chat" }).waitFor();
    await panel.getByText("web search: SaaS revenue growth Q3").waitFor();
    await panel.waitForTimeout(400);
    await plainCheck(panel, "live side panel");
    await panel.screenshot({ path: resolve(shots, "sidepanel-live-dark.png") });
  });

  await step("approving a suggestion sends approve over the stream", async () => {
    await panel.getByRole("button", { name: "Post in chat" }).click();
    await until(() => texts("approve").length === 1, { message: "approve" });
    assert.deepEqual(texts("approve")[0], { type: "approve", interaction_id: 12, chat: true, voice: false });
    await panel.getByText("Sent to the meeting").waitFor();
  });

  await step("send_chat command types into the Meet chat and reports chat_sent", async () => {
    const text = "Q3 revenue grew 12% quarter over quarter, to 4.2 M [1].";
    backend.push({ type: "send_chat", data: { text, interaction_id: 12 } });
    await until(() => meet.evaluate((t) => window.mock.stats().chats.some((c) => c.sender === "You" && c.text === t), text), { message: "message in Meet chat" });
    await until(() => texts("chat_sent").length === 1, { message: "chat_sent" });
    assert.deepEqual(texts("chat_sent")[0], { type: "chat_sent", text });
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(texts("chat").length, 1, "our own posted message is not forwarded back as chat");
    assert.equal(await meet.locator('textarea[aria-label="Send a message"]').inputValue(), "");
  });

  await step("ask box sends a question and shows progress", async () => {
    const box = panel.getByRole("textbox", { name: "Ask Lumi" });
    await box.fill("Summarize the action items so far");
    await box.press("Enter");
    await until(() => texts("ask").length === 1, { message: "ask" });
    assert.deepEqual(texts("ask")[0], { type: "ask", question: "Summarize the action items so far" });
    await panel.locator("div", { hasText: /^Summarize the action items so far$/ }).last().waitFor();
    await until(async () => (await box.inputValue()) === "", { message: "ask box cleared" });
  });

  await step("web search approval: the side panel asks and posts the answer", async () => {
    const meetingId = session().meetingId;
    const link = panel.getByRole("link", { name: /Open meeting page/ });
    await link.waitFor();
    assert.ok((await link.getAttribute("href")).endsWith(`/meetings/${meetingId}`), "meeting page link");
    backend.push({
      type: "tool_approval",
      data: { id: "ap1", meeting_id: meetingId, tool: "web_search", question: "What's the capacity of the Lisbon venue?", query: "Lisbon venue capacity", asker: "Priya", channel: "voice", expires_at: new Date(Date.now() + 90_000).toISOString() },
    });
    await panel.getByText("Can I search the web for this?").waitFor();
    await panel.getByText("Priya asked:").waitFor();
    for (const name of ["Allow once", "Always", "Don't"]) await panel.getByRole("button", { name, exact: true }).waitFor();
    await panel.getByRole("button", { name: "This meeting", exact: true }).click();
    await until(() => backend.state.approvals.length === 1, { message: "approval answer posted" });
    assert.deepEqual(backend.state.approvals[0], { meeting: meetingId, id: "ap1", decision: "meeting" });
    await panel.getByText("Can I search the web for this?").waitFor({ state: "detached" });
    // one answered elsewhere disappears by itself
    backend.push({ type: "tool_approval", data: { id: "ap2", meeting_id: meetingId, question: "Flight time to Lisbon?", asker: "Sam" } });
    await panel.getByText("Sam asked:").waitFor();
    backend.push({ type: "tool_approval_resolved", data: { id: "ap2", decision: "deny" } });
    await panel.getByText("Sam asked:").waitFor({ state: "detached" });
    assert.equal(backend.state.approvals.length, 1);
  });

  await step("speak command plays locally (offscreen) and is recorded", async () => {
    backend.push({ type: "speak", data: { wav_b64: wavBase64(), text: "Revenue grew 12 percent.", interaction_id: 12 } });
    await until(() => feed().speaking?.text === "Revenue grew 12 percent.", { message: "speaking" });
    const errs = hub.log.filter((l) => /offscreen.*(error|pageerror)/i.test(l));
    assert.deepEqual(errs, []);
  });

  await step("connection drop: reconnects with backoff and keeps streaming", async () => {
    const before = backend.state.binaryBytes;
    backend.dropConnection();
    await until(() => session().conn === "reconnecting", { timeout: 4000, message: "reconnecting state" });
    await until(() => backend.state.connections >= 2, { timeout: 8000, message: "second connection" });
    await until(() => session().conn === "open", { message: "open again" });
    await until(() => backend.state.binaryBytes > before + 16000, { message: "audio after reconnect" });
  });

  await step("popup and side panel screenshots while live (dark + light)", async () => {
    await popup.reload();
    await popup.getByText("Transcribing").waitFor();
    await popup.waitForTimeout(300);
    await popup.screenshot({ path: resolve(shots, "popup-live-dark.png") });
    await popup.goto(`${ext.base}/popup.html?tabId=${tabId}&theme=light`);
    await popup.getByText("Transcribing").waitFor();
    await popup.waitForTimeout(300);
    await popup.screenshot({ path: resolve(shots, "popup-live-light.png") });
    const light = await hub.openExtPage(`sidepanel.html?tabId=${tabId}&theme=light`, "ext", { width: 400, height: 860 });
    await light.getByText("Revenue is up, churn looks stable.").waitFor();
    await light.waitForTimeout(400);
    await light.screenshot({ path: resolve(shots, "sidepanel-live-light.png") });
    await light.close();
    await meet.setViewportSize({ width: 1280, height: 720 });
    await meet.screenshot({ path: resolve(shots, "meet-mock-with-indicator.png") });
  });

  await step("Stop from the side panel: stop after audio, summary shown, indicators cleared", async () => {
    await panel.getByRole("button", { name: "Stop transcription" }).click();
    await until(() => texts("stop").length === 1, { message: "stop" });
    await panel.getByText("The team reviewed Q3 results and agreed on the hiring plan for Q4.").waitFor({ timeout: 8000 });
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(await panel.getByText("The backend ended the session.").count(), 0, "a normal stop is not reported as an error");
    await until(() => session().status === "ended", { message: "ended" });
    await panel.getByRole("link", { name: /Open the meeting page/ }).waitFor();
    const href = await panel.getByRole("link", { name: /Open the meeting page/ }).getAttribute("href");
    assert.equal(href, `${backend.url}/meetings/ext2`);
    assert.equal(hub.badges.global, "");
    assert.equal(hub.badges[tabId], "MEET");
    await meet.waitForSelector("meetmind-indicator", { state: "detached" });
    await panel.evaluate(() => document.querySelector(".overflow-y-auto")?.scrollTo(0, 1e6));
    await panel.waitForTimeout(400);
    await panel.screenshot({ path: resolve(shots, "sidepanel-summary-dark.png") });
  });

  await step("closing the Meet tab stops an active session", async () => {
    await hub.sw.evaluate(() => chrome.storage.session.get("x")); // keep the worker busy-free
    const reply = await hub.sw.evaluate((id) => self.__meetmindTest.startSession(id, false), tabId);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    await until(() => session().status === "live" && backend.state.connections >= 3, { message: "second session live" });
    await meet.close();
    await until(() => texts("stop").length === 2, { message: "stop after tab close" });
    await until(() => session().status === "ended", { message: "ended after tab close" });
  });

  await step("rejected token: clear auth error, nothing captured", async () => {
    backend.state.token = "right-token";
    hub.storage.local.settings = { ...hub.storage.local.settings, apiToken: "wrong-token" };
    ({ page: meet, tabId } = await hub.openTab(`${backend.url}/abc-defg-hij`));
    const reply = await hub.sw.evaluate((id) => self.__meetmindTest.startSession(id, false), tabId);
    assert.equal(reply.ok, false);
    assert.equal(reply.errorKind, "auth");
    assert.equal(session().error.kind, "auth");
    await popup.goto(`${ext.base}/popup.html?tabId=${tabId}&theme=dark`);
    await popup.getByText("Check the access code in Settings", { exact: true }).waitFor();
    await popup.getByText("Lumi didn't let this browser in").waitFor();
    await plainCheck(popup, "popup, access code not accepted");
    await popup.waitForTimeout(300);
    await popup.screenshot({ path: resolve(shots, "popup-auth-error-dark.png") });
  });

  await step("backend down: clear error, no session", async () => {
    backend.state.token = "";
    hub.storage.local.settings = { ...hub.storage.local.settings, apiToken: "", backendUrl: "http://127.0.0.1:9" };
    const reply = await hub.sw.evaluate((id) => self.__meetmindTest.startSession(id, false), tabId);
    assert.equal(reply.ok, false);
    assert.equal(reply.errorKind, "backend_down");
  });

  await step("options page renders and the For IT teams check reports in plain words", async () => {
    hub.storage.local.settings = { ...hub.storage.local.settings, backendUrl: backend.url, apiToken: "" };
    for (const theme of ["dark", "light"]) {
      hub.storage.local.settings = { ...hub.storage.local.settings, theme };
      const opts = await hub.openExtPage(`options.html`, "ext", { width: 1100, height: 900 });
      await opts.getByRole("button", { name: "Check", exact: true }).click();
      await opts.getByText("Not needed").waitFor();
      await plainCheck(opts, `options (${theme})`);
      await opts.waitForTimeout(300);
      await opts.screenshot({ path: resolve(shots, `options-${theme}.png`), fullPage: true });
      await opts.close();
    }
  });

  await step("speak-into-call hook is registered only when enabled", async () => {
    assert.equal(hub.registered.length, 0);
    hub.storage.local.settings = { ...hub.storage.local.settings, speakIntoCall: true };
    await hub.sw.evaluate(() => chrome.storage.onChanged._fire({ settings: {} }, "local"));
    await until(() => hub.registered.length === 1, { message: "registered" });
    assert.deepEqual(
      { world: hub.registered[0].world, runAt: hub.registered[0].runAt, js: hub.registered[0].js, matches: hub.registered[0].matches },
      { world: "MAIN", runAt: "document_start", js: ["main-hook.js"], matches: ["https://meet.google.com/*"] },
    );
    hub.storage.local.settings = { ...hub.storage.local.settings, speakIntoCall: false };
    await hub.sw.evaluate(() => chrome.storage.onChanged._fire({ settings: {} }, "local"));
    await until(() => hub.registered.length === 0, { message: "unregistered" });
  });

  await step("idle screenshots: popup without a Meet tab, side panel idle, permission page", async () => {
    await hub.sw.evaluate(() => chrome.runtime.onMessage._fire({ target: "sw", kind: "session/reset" }, { id: chrome.runtime.id }, () => undefined));
    await until(() => session().status === "idle", { message: "idle" });
    for (const theme of ["dark", "light"]) {
      const p = await hub.openExtPage(`popup.html?theme=${theme}`, "ext", { width: 360, height: 560 });
      await p.getByText("Connected to your team's Lumi").waitFor();
      await p.waitForTimeout(400);
      await p.screenshot({ path: resolve(shots, `popup-idle-${theme}.png`) });
      await p.close();
      const sp = await hub.openExtPage(`sidepanel.html?tabId=${tabId}&theme=${theme}`, "ext", { width: 400, height: 760 });
      await sp.getByText("Transcribe this meeting").waitFor();
      await sp.waitForTimeout(400);
      await sp.screenshot({ path: resolve(shots, `sidepanel-idle-${theme}.png`) });
      await sp.close();
    }
    const perm = await hub.openExtPage(`permission.html?theme=dark`, "ext", { width: 640, height: 480 });
    await perm.getByText("Microphone access").waitFor();
    await perm.waitForTimeout(300);
    await perm.screenshot({ path: resolve(shots, "permission-dark.png") });
  });

  // ---------------------------------------------------------------- v2: "Hey, can I join in?"
  const companion = backend.state.companion;
  const joinMeet = async (code, title) => {
    const t = await hub.openTab(`${backend.url}/${code}`);
    await t.page.fill('input[aria-label="Your name"]', "Alex");
    await t.page.evaluate((ttl) => (document.title = `Meet - ${ttl}`), title);
    await t.page.click("#ask");
    await t.page.waitForSelector('button[aria-label="Leave call"]', { state: "visible", timeout: 8000 });
    await until(() => hub.storage.session.meetTabs?.[t.tabId]?.inCall, { message: `inCall ${code}` });
    return t;
  };
  const prompt = (id) => hub.storage.session.joinPrompts?.[id];
  let askTab;

  await step("call is reported to the backend; with no desktop app answering, badge ? and a join prompt", async () => {
    await hub.sw.evaluate(() => chrome.runtime.onMessage._fire({ target: "sw", kind: "session/reset" }, { id: chrome.runtime.id }, () => undefined));
    companion.enabled = true;
    companion.decision = "ask";
    await hub.sw.evaluate(() => self.__meetmindTest.setGraceMs(700));
    askTab = await joinMeet("kfp-qwzt-rvn", "Design review");
    await until(() => companion.reports.length === 1, { message: "detection report" });
    assert.deepEqual(
      { source: companion.reports[0].source, app: companion.reports[0].app, url: companion.reports[0].url },
      { source: "extension", app: "google_meet", url: `${backend.url}/kfp-qwzt-rvn` },
    );
    assert.equal(hub.badges[askTab.tabId], "MEET", "no prompt during the grace period (the desktop app may answer)");
    await until(() => hub.badges[askTab.tabId] === "?", { message: "? badge" });
    assert.equal(prompt(askTab.tabId).detectionId, "det1");
    assert.equal(companion.responses.length, 0, "nothing is answered without the user");
    // the same meeting is reported once, however often the content script reports state
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(companion.reports.length, 1);
  });

  await step("side panel and popup show the prompt; Join needs the consent checkbox", async () => {
    for (const theme of ["dark", "light"]) {
      const sp = await hub.openExtPage(`sidepanel.html?tabId=${askTab.tabId}&theme=${theme}`, "ext", { width: 400, height: 760 });
      await sp.getByText("Hey, can I join in?").waitFor();
      assert.equal(await sp.getByRole("button", { name: "Join", exact: true }).isDisabled(), true);
      await sp.waitForTimeout(400);
      await sp.screenshot({ path: resolve(shots, `sidepanel-join-prompt-${theme}.png`) });
      await sp.close();
    }
    await popup.goto(`${ext.base}/popup.html?tabId=${askTab.tabId}&theme=dark`);
    await popup.getByText("Hey, can I join in?").waitFor();
    await popup.getByText("Connected to your team's Lumi").waitFor();
    await popup.waitForTimeout(400);
    await popup.screenshot({ path: resolve(shots, "popup-join-prompt-dark.png") });
    await popup.goto(`${ext.base}/popup.html?tabId=${askTab.tabId}&theme=light`);
    await popup.getByText("Hey, can I join in?").waitFor();
    await popup.waitForTimeout(400);
    await popup.screenshot({ path: resolve(shots, "popup-join-prompt-light.png") });
  });

  await step("Join from the popup answers the detection (join, listen_local) and starts the capture flow", async () => {
    await popup.getByRole("checkbox").check();
    await popup.getByRole("button", { name: "Join", exact: true }).click();
    await until(() => companion.responses.length === 1, { message: "respond" });
    assert.deepEqual(companion.responses[0], { id: "det1", action: "join", mode: "listen_local" });
    // the harness has no chrome.tabCapture: the usual capture error, and the backend session is cleaned up
    await popup.getByText("Tab audio could not be captured").waitFor({ timeout: 8000 });
    const joined = backend.state.sessions.at(-1).meeting;
    assert.equal(joined.mode, "local", "the session is the one the backend created for the detection");
    await until(() => backend.state.requests.includes(`POST /api/meetings/${joined.id}/stop`), { message: "cleanup stop" });
    assert.equal(prompt(askTab.tabId), undefined, "prompt cleared");
    assert.equal(hub.badges[askTab.tabId], "MEET");
  });

  await step("desktop app answered first: no prompt in the extension", async () => {
    companion.desktopAnswers = true;
    const t = await joinMeet("bcd-efgh-ijk", "Answered on the desktop");
    await until(() => companion.reports.length === 2, { message: "second report" });
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(prompt(t.tabId), undefined);
    assert.equal(hub.badges[t.tabId], "MEET");
    companion.desktopAnswers = false;
    await t.page.close();
  });

  let quietTab;
  await step("join from the prompt (synthetic audio) streams to the session the backend created", async () => {
    const t = await joinMeet("qrs-tuvw-xyz", "Weekly sync");
    await until(() => prompt(t.tabId), { message: "prompt" });
    const before = backend.state.connections;
    const reply = await hub.sw.evaluate((id) => self.__meetmindTest.answerPrompt(id, "join", true), t.tabId);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    const created = backend.state.sessions.at(-1).meeting;
    assert.equal(created.mode, "local");
    assert.equal(session().meetingId, created.id);
    await until(() => backend.state.connections > before && backend.state.sockets.at(-1).meetingId === created.id, { message: "stream for the joined session" });
    await until(() => session().status === "live" && session().conn === "open", { message: "live" });
    assert.equal(hub.badges[t.tabId], "REC");
    assert.equal(prompt(t.tabId), undefined);
    assert.equal(backend.state.sessions.filter((x) => x.meeting.url === `${backend.url}/qrs-tuvw-xyz`).length, 1, "no second session via /api/extension/sessions");
    await hub.sw.evaluate(() => self.__meetmindTest.stopSession());
    await until(() => session().status === "ended", { message: "ended" });
    await t.page.close();
  });

  await step("decision join: starts by itself only with consent from earlier in this session", async () => {
    companion.decision = "join";
    companion.detections.length = 0; // a later call of the same meeting (past the 10-minute dedupe)
    const responsesBefore = companion.responses.length;
    const t = await joinMeet("qrs-tuvw-xyz", "Weekly sync");
    // consent was given for qrs-tuvw-xyz above: the extension tries to start right away (the harness then
    // fails the tab capture, as Chrome would without a click on the toolbar icon) and asks instead
    await until(() => companion.responses.length === responsesBefore + 1, { message: "auto join" });
    assert.equal(companion.responses.at(-1).action, "join");
    await until(() => prompt(t.tabId)?.note, { message: "fallback prompt" });
    // setPrompt saves the prompt first and updates the badge right after, so wait for the badge too
    await until(() => hub.badges[t.tabId] === "?", { timeout: 3000, message: `badge "?" (is ${JSON.stringify(hub.badges[t.tabId])})` });
    await t.page.close();

    companion.decision = "quiet";
    quietTab = await joinMeet("lmn-opqr-stu", "Board prep");
    await until(() => prompt(quietTab.tabId), { message: "quiet prompt" });
    assert.equal(companion.responses.length, responsesBefore + 1, "no consent yet for this meeting: nothing starts");
    assert.equal(prompt(quietTab.tabId).decision, "quiet");
  });

  await step("Not now declines the detection and clears the prompt", async () => {
    const sp = await hub.openExtPage(`sidepanel.html?tabId=${quietTab.tabId}&theme=dark`, "ext", { width: 400, height: 760 });
    await sp.getByRole("button", { name: "Join quietly" }).waitFor();
    await sp.getByRole("button", { name: "Not now" }).click();
    await until(() => companion.responses.at(-1)?.action === "decline", { message: "decline" });
    await until(() => prompt(quietTab.tabId) === undefined, { message: "prompt cleared" });
    assert.equal(hub.badges[quietTab.tabId], "MEET");
    await sp.getByText("Transcribe this meeting").waitFor();
    await sp.close();
  });

  // ---------------------------------------------------------------- v4: pairing with the Lumi app, screen, call events
  let pairTab, panel4, pairedMeetingId;
  const pairedReply = { type: "paired", engine_url: backend.url, token: "ext-key", account: { name: "Priya Shah", email: "priya@acme.com", picture: "" }, app_version: "4.0.0" };

  await step("pairing: without Lumi installed the side panel says Open Lumi on this computer, with Get Lumi", async () => {
    companion.enabled = false;
    hub.storage.local.settings = { ...hub.storage.local.settings, backendUrl: "", apiToken: "" };
    delete hub.storage.local.pairing;
    hub.nativeHost = () => ({ error: "Specified native messaging host not found." });
    await hub.sw.evaluate(() => self.__meetmindTest.setPairOptions({ attempts: 6, delayMs: 600 }));
    const before = hub.nativeRequests.length;
    pairTab = await joinMeet("pqr-stuv-wxy", "Launch review");
    panel4 = await hub.openExtPage(`sidepanel.html?tabId=${pairTab.tabId}&theme=dark`, "ext", { width: 400, height: 860 });
    await panel4.getByText("Open Lumi on this computer").first().waitFor();
    await panel4.getByRole("button", { name: /Get Lumi/ }).waitFor();
    const req = hub.nativeRequests.slice(before);
    assert.ok(req.length >= 1, "the extension asked the native messaging host");
    assert.deepEqual(req[0], { name: "ai.lumi.desktop", msg: { type: "pair", version: 1 } });
    // every page that opens asks the worker to pair again while Lumi isn't found, so a second run can be
    // "checking" at this moment: wait for it to end as "missing" too
    await until(() => hub.storage.local.pairing?.status === "missing", { message: "pairing ends as missing" });
    await panel4.getByRole("button", { name: /Get Lumi/ }).click();
    await until(() => hub.createdTabs.includes("https://lohit-swarna.github.io/lumi/download/"), { message: "download page opened" });
    await plainCheck(panel4, "side panel, Lumi not installed");
    const pp = await hub.openExtPage(`popup.html?tabId=${pairTab.tabId}&theme=dark`, "ext", { width: 360, height: 600 });
    await pp.getByText("Open Lumi on this computer").first().waitFor();
    await plainCheck(pp, "popup, Lumi not installed");
    await pp.close();
  });

  await step("pairing: the host starts the app, the extension retries and shows Connected to Lumi + Signed in as", async () => {
    const replies = [{ type: "not_running" }, { type: "starting" }, pairedReply];
    hub.nativeHost = () => ({ reply: replies.length > 1 ? replies.shift() : replies[0] });
    backend.state.token = "ext-key"; // the engine only accepts the key from the pairing
    await panel4.getByRole("button", { name: "Try again" }).click();
    await panel4.getByText("Lumi is starting\u2026").waitFor({ timeout: 6000 });
    await panel4.getByText("Connected to Lumi", { exact: true }).waitFor({ timeout: 8000 });
    await panel4.getByText("Signed in as Priya Shah").waitFor();
    const pairing = hub.storage.local.pairing;
    assert.deepEqual({ status: pairing.status, engineUrl: pairing.engineUrl, token: pairing.token }, { status: "paired", engineUrl: backend.url, token: "ext-key" });
    assert.ok(hub.nativeRequests.every((r) => r.msg.type === "pair" && r.msg.version === 1));
    await plainCheck(panel4, "side panel, paired");
  });

  await step("a session through the paired app uses the paired address and key", async () => {
    await hub.sw.evaluate(() => chrome.runtime.onMessage._fire({ target: "sw", kind: "session/reset" }, { id: chrome.runtime.id }, () => undefined));
    const authsBefore = backend.state.auths.length;
    const connsBefore = backend.state.connections;
    const reply = await hub.sw.evaluate((id) => self.__meetmindTest.startSession(id, true), pairTab.tabId);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    pairedMeetingId = reply.meetingId;
    assert.ok(backend.state.auths.slice(authsBefore).includes("Bearer ext-key"), "REST calls carry the paired key");
    await until(() => backend.state.connections > connsBefore && backend.state.sockets.at(-1).meetingId === pairedMeetingId, { message: "stream with the paired key" });
    await until(() => session().status === "live" && session().conn === "open", { message: "live (paired)" });
    assert.equal(session().dashboardLink, "", "the meeting page lives in the Lumi app");
  });

  await step("Describe the screen: the side panel captures the Meet tab and posts it; Lumi can ask too", async () => {
    await panel4.getByRole("button", { name: "Describe the screen" }).click();
    await until(() => backend.state.screens.length === 1, { message: "screen POST" });
    const shot = backend.state.screens[0];
    assert.match(shot.contentType, /^multipart\/form-data; boundary=/);
    assert.equal(shot.meeting, pairedMeetingId);
    assert.ok(shot.field && shot.png, "a PNG in the image field");
    assert.equal(shot.requestId, undefined);
    assert.equal(backend.state.auths.at(-1), "Bearer ext-key");
    // the engine describes the picture when asked: the extension asks right after posting it
    await until(() => texts("ask").some((t) => t.question === "What's on the screen?"), { message: "ask about the screen" });
    await panel4.getByText('A shared slide titled "Q3 revenue" with a bar chart (1).').first().waitFor();
    await panel4.getByLabel("On the screen").waitFor();
    await panel4.getByRole("button", { name: "Describe the screen" }).waitFor();
    assert.equal(await panel4.locator('[data-source="screen"]').count(), 1, "one screen line in the timeline");
    // "Lumi, what's on the screen?": the engine asks the extension for a picture
    backend.push({ type: "capture_screen", data: { request_id: "r42", asked_by: "Sam" } });
    await until(() => backend.state.screens.length === 2, { message: "screen POST on request" });
    assert.equal(backend.state.screens[1].requestId, "r42");
    assert.equal(hub.captures, 2);
    await panel4.getByText('A shared slide titled "Q3 revenue" with a bar chart (2).').first().waitFor();
    assert.equal(texts("ask").filter((t) => t.question === "What's on the screen?").length, 1, "no extra ask when Lumi asked for the picture");
  });

  await step("call events show as plain lines; approvals name what Lumi wants to do", async () => {
    backend.push({ type: "muted_by_host", data: {} });
    backend.push({ type: "platform_changed", data: { platform: "google_meet", missing: ["chat"] } });
    backend.push({ type: "fallback_local", data: { meeting_id: pairedMeetingId, reason: "failed: websocket to the server closed" } });
    backend.push({ type: "rejoining", data: { attempt: 1 } });
    await panel4.getByText("The host muted Lumi. It will answer in the chat instead.").waitFor();
    await panel4.getByText(/^Google Meet changed how it looks/).waitFor();
    await panel4.getByText("Lumi couldn't join the call itself, so it's listening on this computer instead.").waitFor();
    await panel4.getByText(/joining again/).waitFor();
    backend.push({ type: "tool_approval", data: { id: "ap9", meeting_id: pairedMeetingId, tool: "create_board", question: "ideas for the launch", asker: "Sam" } });
    await panel4.getByText("Can I start a whiteboard for this?").waitFor();
    await panel4.getByText("New whiteboard").waitFor();
    await plainCheck(panel4, "side panel with call events");
    await panel4.getByRole("button", { name: "Allow once", exact: true }).click();
    await until(() => backend.state.approvals.at(-1)?.id === "ap9", { message: "approval answer" });
    assert.deepEqual(backend.state.approvals.at(-1), { meeting: pairedMeetingId, id: "ap9", decision: "once" });
    backend.push({ type: "tool_approval", data: { id: "ap10", meeting_id: pairedMeetingId, tool: "share_recap", question: "", asker: "Priya" } });
    await panel4.getByText("Can I share a recap in the call?").waitFor();
    backend.push({ type: "tool_approval_resolved", data: { id: "ap10", decision: "deny" } });
    await panel4.getByText("Can I share a recap in the call?").waitFor({ state: "detached" });
  });

  await step("\"Lumi, stop listening\" from anyone: the extension stops capturing", async () => {
    const stops = texts("stop").length;
    backend.push({ type: "stopped_listening", data: { by: "Sam" } });
    await until(() => texts("stop").length === stops + 1, { message: "stop sent" });
    await panel4.getByText("Sam asked Lumi to stop listening. Lumi stopped.").waitFor();
    await until(() => session().status === "ended", { message: "ended" });
    await panel4.getByText("The notes, transcript and this summary are also in the Lumi app.").waitFor();
    await plainCheck(panel4, "side panel after stop listening");
  });

  await step("no technical words on any page (paired, team address, wrong code, not answering)", async () => {
    for (const path of [`popup.html?tabId=${pairTab.tabId}&theme=light`, "options.html", `sidepanel.html?tabId=${pairTab.tabId}&theme=light`]) {
      const pg = await hub.openExtPage(path, "ext", { width: 900, height: 900 });
      await pg.getByText(/Connected to Lumi|Lumi on this computer/).first().waitFor();
      await pg.waitForTimeout(200);
      await plainCheck(pg, `${path} (paired)`);
      await pg.close();
    }
    // a team address with a wrong access code
    hub.storage.local.settings = { ...hub.storage.local.settings, backendUrl: backend.url, apiToken: "wrong" };
    const opts = await hub.openExtPage("options.html", "ext", { width: 1100, height: 900 });
    await opts.getByText("Team address").waitFor();
    await opts.getByRole("button", { name: "Check", exact: true }).click();
    await opts.getByText("Not accepted").waitFor();
    await plainCheck(opts, "options, wrong access code");
    await opts.close();
    const pp = await hub.openExtPage(`popup.html?tabId=${pairTab.tabId}&theme=dark`, "ext", { width: 360, height: 600 });
    await pp.getByText("Check the access code in Settings", { exact: true }).waitFor();
    await plainCheck(pp, "popup, wrong access code");
    // nobody answering at the team address
    hub.storage.local.settings = { ...hub.storage.local.settings, backendUrl: "http://127.0.0.1:9", apiToken: "" };
    await pp.reload();
    await pp.getByText("Your team's Lumi isn't answering").waitFor();
    await plainCheck(pp, "popup, team not answering");
    await pp.close();
    assert.ok(plainChecked >= 15, `checked ${plainChecked} pages`);
  });
} finally {
  const pageErrors = hub.log.filter((l) => /pageerror/.test(l));
  if (pageErrors.length) console.log("page errors:\n  " + pageErrors.join("\n  "));
  if (process.env.VERBOSE) console.log(hub.log.join("\n"));
  await browser.close();
  await backend.close();
  await ext.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} steps passed. Audio: ${backend.state.binaryFrames} frames, ${backend.state.binaryBytes} bytes.`);
  if (failed || pageErrors.length) process.exitCode = 1;
}

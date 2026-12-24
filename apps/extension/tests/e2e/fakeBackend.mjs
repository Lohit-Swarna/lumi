// Minimal fake Lumi backend implementing the parts of docs/architecture/interfaces.md the extension
// uses: /api/health, /api/auth/status, /api/config, POST /api/extension/sessions, GET/POST meeting
// routes, the extension stream WebSocket and (when `state.companion.enabled`) the v2 companion endpoints
// (POST/GET /api/companion/detections, POST .../respond). It records what the extension sends and lets the
// test push events and commands. It also serves a local copy of the Meet mock page at /<meeting-code>.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, "../fixtures");

export async function startFakeBackend({ port = 0, token = "" } = {}) {
  const state = {
    token,
    sessions: [],
    sockets: [],
    connections: 0,
    binaryBytes: 0,
    binaryFrames: 0,
    frameSizes: [],
    peak: 0,
    texts: [],
    requests: [],
    /** v3: answers to web-search approvals ({ meeting, id, decision }) */
    approvals: [],
    /** v4: screen pictures posted for a description ({ meeting, contentType, bytes, png, requestId }) */
    screens: [],
    /** v4: Authorization header of every request, to check the paired key is used */
    auths: [],
    // v2 companion: off by default (404, like an older backend) so the classic flow is tested unchanged
    companion: {
      enabled: false,
      /** decision for new detections: ask | join | quiet | ignore */
      decision: "ask",
      /** simulate the desktop app answering every new detection right away */
      desktopAnswers: false,
      detections: [],
      reports: [],
      responses: [],
    },
  };
  let nextId = 1;
  let nextDet = 1;

  const authed = (req, url) => {
    if (!state.token) return true;
    const h = req.headers.authorization || "";
    return h === `Bearer ${state.token}` || url.searchParams.get("token") === state.token;
  };

  const send = (res, status, body, type = "application/json") => {
    res.writeHead(status, { "Content-Type": type, "Access-Control-Allow-Origin": "*" });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    state.requests.push(`${req.method} ${url.pathname}`);
    state.auths.push(req.headers.authorization || "");
    const chunks = [];
    let raw = "";
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const rawBuf = Buffer.concat(chunks);
      raw = rawBuf.toString("utf8");
      const p = url.pathname;
      if (req.method === "OPTIONS") {
        // CORS preflight (the contract allows chrome-extension:// origins; the harness serves pages over http)
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        });
        return res.end();
      }
      if (p === "/api/auth/status") return send(res, 200, { auth_required: !!state.token, password_login: false });
      if (/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(p)) return send(res, 200, readFileSync(resolve(fixtures, "meet-mock.html"), "utf8"), "text/html");
      if (p === "/mock/assets/mockcore.js") return send(res, 200, readFileSync(resolve(fixtures, "mockcore.js"), "utf8"), "text/javascript");
      if (p === "/favicon.ico") return send(res, 404, {});
      if (!authed(req, url)) return send(res, 401, { detail: "Invalid or missing API token" });
      if (p === "/api/health") return send(res, 200, { ok: true, version: "1.0.0" });
      if (p === "/api/config") return send(res, 200, { bot_name: "Lumi" });
      if (p.startsWith("/api/companion/") && !state.companion.enabled) return send(res, 404, { detail: "Not Found" });
      if (p === "/api/companion/detections" && req.method === "POST") {
        const body = JSON.parse(raw || "{}");
        state.companion.reports.push(body);
        const c = state.companion;
        const dup = c.detections.find((d) => d.url === body.url && Date.now() - d.created < 600_000);
        if (dup) return send(res, 200, dup.obj);
        const obj = {
          id: `det${nextDet++}`,
          app: body.app,
          title: body.title || "",
          url: body.url || "",
          decision: c.decision,
          reason: { ask: "Your default: always ask", join: "Your default: join without asking", quiet: "Your default: join quietly", ignore: "Your default: never join" }[c.decision],
          expires_at: new Date(Date.now() + 45_000).toISOString(),
          status: c.desktopAnswers ? "joined" : "pending",
          meeting_id: null,
        };
        c.detections.push({ url: obj.url, created: Date.now(), obj });
        return send(res, 200, obj);
      }
      if (p === "/api/companion/detections" && req.method === "GET") {
        const list = state.companion.detections.map((d) => d.obj);
        return send(res, 200, url.searchParams.get("active") === "true" ? list.filter((d) => d.decision === "ask" && d.status === "pending") : list);
      }
      const r = p.match(/^\/api\/companion\/detections\/([^/]+)\/respond$/);
      if (r && req.method === "POST") {
        const body = JSON.parse(raw || "{}");
        state.companion.responses.push({ id: r[1], ...body });
        const d = state.companion.detections.find((x) => x.obj.id === r[1]);
        if (!d) return send(res, 404, { detail: "Detection not found" });
        if (d.obj.status !== "pending") return send(res, 409, { detail: "Already answered" });
        if (body.action !== "join") {
          d.obj = { ...d.obj, status: "declined" };
          return send(res, 200, { detection: d.obj });
        }
        const meeting = {
          id: `loc${nextId++}`,
          title: d.obj.title || "Meet call",
          url: d.obj.url,
          platform: "google_meet",
          mode: "local",
          bot_name: "Lumi",
          status: "in_meeting",
          response_policy: d.obj.decision === "quiet" ? "silent" : "suggest",
          participants: [],
          created_at: new Date().toISOString(),
          summary: null,
        };
        state.sessions.push({ body: { detection: d.obj.id }, meeting });
        d.obj = { ...d.obj, status: "joined", meeting_id: meeting.id };
        return send(res, 200, { detection: d.obj, meeting, stream_url: `/api/extension/sessions/${meeting.id}/stream` });
      }
      if (p === "/api/extension/sessions" && req.method === "POST") {
        const body = JSON.parse(raw || "{}");
        const meeting = {
          id: `ext${nextId++}`,
          title: body.title || "Meet call",
          url: body.meeting_url,
          platform: "google_meet",
          mode: "extension",
          bot_name: body.bot_name || "Lumi",
          status: "in_meeting",
          response_policy: body.response_policy || "suggest",
          participants: [],
          created_at: new Date().toISOString(),
          summary: null,
        };
        state.sessions.push({ body, meeting });
        return send(res, 200, meeting);
      }
      const ta = p.match(/^\/api\/meetings\/([^/]+)\/tool-approvals\/([^/]+)$/);
      if (ta && req.method === "POST") {
        const body = JSON.parse(raw || "{}");
        state.approvals.push({ meeting: decodeURIComponent(ta[1]), id: decodeURIComponent(ta[2]), decision: body.decision });
        return send(res, 200, { approval: { id: decodeURIComponent(ta[2]), decision: body.decision } });
      }
      const sc = p.match(/^\/api\/meetings\/([^/]+)\/screen$/);
      if (sc && req.method === "POST") {
        // multipart form: field "image" (PNG), optional "request_id"
        const contentType = req.headers["content-type"] || "";
        const pngAt = rawBuf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        const rid = /name="request_id"\r\n\r\n([^\r]*)/.exec(raw)?.[1];
        state.screens.push({ meeting: decodeURIComponent(sc[1]), contentType, bytes: rawBuf.length, png: pngAt >= 0, field: /name="image"/.test(raw), requestId: rid });
        // like the engine: the picture is kept for a moment and described when someone asks (or Lumi asked for it)
        state.lastScreen = { meeting: decodeURIComponent(sc[1]), at: Date.now() };
        if (rid) setTimeout(() => describeScreen("Lumi"), 50);
        return send(res, 200, { received: true, bytes: rawBuf.length });
      }
      const m = p.match(/^\/api\/meetings\/([^/]+)(\/stop)?$/);
      if (m) {
        const s = state.sessions.find((x) => x.meeting.id === m[1]);
        if (!s) return send(res, 404, { detail: "not found" });
        return send(res, 200, m[2] ? s.meeting : { meeting: s.meeting, segments: [], interactions: [] });
      }
      return send(res, 404, { detail: "not found" });
    });
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://localhost");
    const m = url.pathname.match(/^\/api\/extension\/sessions\/([^/]+)\/stream$/);
    if (!m || !authed(req, url)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      state.connections++;
      ws.meetingId = m[1];
      state.sockets.push(ws);
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          const buf = Buffer.from(data);
          state.binaryBytes += buf.length;
          state.binaryFrames++;
          state.frameSizes.push(buf.length);
          for (let i = 0; i + 1 < buf.length; i += 2) state.peak = Math.max(state.peak, Math.abs(buf.readInt16LE(i)));
          return;
        }
        const msg = JSON.parse(String(data));
        state.texts.push(msg);
        if (msg.type === "ask" && /on the screen/i.test(msg.question) && state.lastScreen) setTimeout(() => describeScreen("You"), 50);
        if (msg.type === "stop") {
          const s = state.sessions.find((x) => x.meeting.id === ws.meetingId);
          const meeting = { ...(s?.meeting ?? {}), status: "ended" };
          setTimeout(() => {
            push({ type: "status", data: meeting });
            push({
              type: "summary",
              data: {
                title: "Quarterly planning",
                overview: "The team reviewed Q3 results and agreed on the hiring plan for Q4.",
                key_points: ["Revenue grew 12 percent quarter over quarter", "Churn is stable at 2.1 percent"],
                decisions: ["Open two backend roles in Q4"],
                action_items: [{ owner: "Priya", task: "Draft the Q4 hiring plan", due: "Friday" }],
                open_questions: ["Do we expand to the EU market this year?"],
                topics: ["revenue", "hiring"],
              },
            });
            setTimeout(() => ws.close(1000, "session ended"), 100);
          }, 300);
        }
      });
    });
  });

  function describeScreen(askedBy) {
    const n = state.screens.length;
    const seg = { id: 9000 + n, meeting_id: state.lastScreen.meeting, source: "screen", speaker: "Shared screen", offset_s: 30 + n, text: `A shared slide titled "Q3 revenue" with a bar chart (${n}).` };
    state.lastScreen = null;
    push({ type: "segment", data: seg });
    push({ type: "screen_description", data: { text: seg.text, segment_id: seg.id, asked_by: askedBy } });
  }

  function push(event) {
    const ws = state.sockets.filter((s) => s.readyState === 1).at(-1);
    if (!ws) throw new Error("no open extension stream");
    ws.send(JSON.stringify({ meeting_id: ws.meetingId, ...event }));
  }

  /** Drop the current stream connection abruptly (simulates a network blip / backend restart). */
  function dropConnection() {
    for (const ws of state.sockets) if (ws.readyState === 1) ws.terminate();
  }

  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  const address = server.address();
  return {
    state,
    push,
    dropConnection,
    port: address.port,
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((r) => {
        for (const ws of state.sockets) ws.terminate();
        wss.close();
        server.close(() => r());
      }),
  };
}

// run standalone: node tests/e2e/fakeBackend.mjs [port]
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const b = await startFakeBackend({ port: Number(process.argv[2] || 8000) });
  console.log(`fake backend on ${b.url}`);
}

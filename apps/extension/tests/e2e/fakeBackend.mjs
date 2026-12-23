// Minimal fake MeetMind backend implementing the parts of docs/architecture/interfaces.md the extension
// uses: /api/health, /api/auth/status, /api/config, POST /api/extension/sessions, GET/POST meeting
// routes and the extension stream WebSocket. It records what the extension sends and lets the test
// push events and commands. It also serves a local copy of the Meet mock page at /<meeting-code>.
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
  };
  let nextId = 1;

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
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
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
      if (p === "/api/config") return send(res, 200, { bot_name: "Nova" });
      if (p === "/api/extension/sessions" && req.method === "POST") {
        const body = JSON.parse(raw || "{}");
        const meeting = {
          id: `ext${nextId++}`,
          title: body.title || "Meet call",
          url: body.meeting_url,
          platform: "google_meet",
          mode: "extension",
          bot_name: body.bot_name || "Nova",
          status: "in_meeting",
          response_policy: body.response_policy || "suggest",
          participants: [],
          created_at: new Date().toISOString(),
          summary: null,
        };
        state.sessions.push({ body, meeting });
        return send(res, 200, meeting);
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

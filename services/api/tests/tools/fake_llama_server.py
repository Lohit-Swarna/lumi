"""A stand-in for llama.cpp's llama-server, for the runtime supervisor tests.

Accepts the same command-line flags the runtime passes (-m, --port, --host, --embeddings, ...),
answers /health, /v1/models, /v1/chat/completions (also streaming) and /v1/embeddings, and records
every request body to $FAKE_LLAMA_LOG (one JSON line each). $FAKE_LLAMA_CRASH_AFTER=<seconds> makes
it exit with code 3 after that long (only on the first start when $FAKE_LLAMA_CRASH_ONCE names a
marker file); $FAKE_LLAMA_LOAD_S delays /health (503 while "loading").
"""
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

args = sys.argv[1:]


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


PORT = int(arg("--port", "8080"))
HOST = arg("--host", "127.0.0.1")
MODEL = arg("-m", "")
EMBED = "--embeddings" in args
STARTED = time.monotonic()
LOAD_S = float(os.environ.get("FAKE_LLAMA_LOAD_S", "0"))
LOG = os.environ.get("FAKE_LLAMA_LOG")

if not os.path.isfile(MODEL):
    print(f"error: model file not found: {MODEL}", file=sys.stderr)
    sys.exit(1)


def record(kind, body):
    if LOG:
        with open(LOG, "a") as f:
            f.write(json.dumps({"kind": kind, "port": PORT, "embed": EMBED, "body": body, "argv": args}) + "\n")


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            if time.monotonic() - STARTED < LOAD_S:
                return self._json(503, {"error": {"message": "Loading model"}})
            return self._json(200, {"status": "ok"})
        if self.path == "/v1/models":
            return self._json(200, {"data": [{"id": MODEL}]})
        self._json(404, {})

    def do_POST(self):
        n = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        record(self.path, body)
        if self.path == "/v1/embeddings":
            if not EMBED:
                return self._json(501, {"error": {"message": "embeddings not enabled"}})
            texts = body["input"] if isinstance(body["input"], list) else [body["input"]]
            return self._json(200, {"data": [{"index": i, "embedding": [float(len(t)), 1.0, 0.5]}
                                             for i, t in enumerate(texts)]})
        if self.path == "/v1/chat/completions":
            if EMBED:
                return self._json(501, {"error": {"message": "this server only does embeddings"}})
            if body.get("response_format") and os.environ.get("FAKE_LLAMA_NO_GRAMMAR"):
                return self._json(400, {"error": {"message": "Failed to initialize samplers"}})
            last = body["messages"][-1]["content"]
            reply = "<think>\n\n</think>\n\n" + ('{"ok": true}' if body.get("response_format") else f"echo: {last}")
            if body.get("stream"):
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.end_headers()
                for piece in ["<thi", "nk>hidden</th", "ink>", "echo", ": ", last]:
                    chunk = {"choices": [{"delta": {"content": piece}}]}
                    self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                self.wfile.write(b"data: [DONE]\n\n")
                return
            return self._json(200, {"choices": [{"message": {"role": "assistant", "content": reply}}]})
        self._json(404, {})


crash = os.environ.get("FAKE_LLAMA_CRASH_AFTER")
marker = os.environ.get("FAKE_LLAMA_CRASH_ONCE")
if crash and (not marker or not os.path.exists(marker)):
    if marker:
        open(marker, "w").close()
    threading.Timer(float(crash), lambda: os._exit(3)).start()

ThreadingHTTPServer((HOST, PORT), H).serve_forever()

"""A tiny stand-in for the Ollama API, for developing and testing the desktop app without
downloading real models. Implements GET /api/tags and a streaming POST /api/pull.

    python scripts/mock_ollama.py [--port 11434] [--seconds 20]
"""
from __future__ import annotations

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELS = [{"name": "nomic-embed-text:latest", "model": "nomic-embed-text:latest", "size": 274302450,
           "modified_at": "2026-12-01T10:00:00Z", "details": {"parameter_size": "137M", "quantization_level": "F16"}}]
SECONDS = 20.0


class Handler(BaseHTTPRequestHandler):
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        if self.path == "/api/tags":
            return self._json({"models": MODELS})
        if self.path in ("/", "/api/version"):
            return self._json({"version": "0.0.0-mock"})
        self._json({"error": "not found"}, 404)

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        req = json.loads(self.rfile.read(length) or b"{}")
        if self.path != "/api/pull":
            return self._json({"error": "not found"}, 404)
        name = req.get("model") or req.get("name") or "qwen3:4b"
        total = 2_497_293_931
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()

        def emit(obj):
            self.wfile.write((json.dumps(obj) + "\n").encode())
            self.wfile.flush()

        emit({"status": "pulling manifest"})
        steps = max(1, int(SECONDS * 4))
        for i in range(1, steps + 1):
            time.sleep(SECONDS / steps)
            emit({"status": "pulling 163553aea1b1", "digest": "sha256:163553aea1b1", "total": total,
                  "completed": total * i // steps})
        for s in ("verifying sha256 digest", "writing manifest", "success"):
            emit({"status": s})
        if not any(m["name"] == name for m in MODELS):
            MODELS.append({"name": name, "model": name, "size": total, "modified_at": "2026-12-23T12:00:00Z",
                           "details": {"parameter_size": "4.0B", "quantization_level": "Q4_K_M"}})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=11434)
    p.add_argument("--seconds", type=float, default=20.0)
    a = p.parse_args()
    SECONDS = a.seconds
    ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()

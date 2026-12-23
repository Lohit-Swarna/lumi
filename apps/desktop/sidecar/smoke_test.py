"""Start a built meetmind-api sidecar with fake AI backends and check that it answers.

Usage: python smoke_test.py <path-to-meetmind-api> [--port 8765] [--timeout 90]
Exit code 0 when GET /api/health and GET /api/config answer with JSON. Standard library only,
so it runs with any Python 3.11+ on Linux, macOS and Windows.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request


def get(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=3) as r:  # noqa: S310 (local URL)
        return json.loads(r.read().decode())


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("binary")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--timeout", type=float, default=90)
    a = p.parse_args()

    data = tempfile.mkdtemp(prefix="meetmind-smoke-")
    env = dict(os.environ, MA_DATA_DIR=data, MA_LLM_BACKEND="fake", MA_STT_BACKEND="fake",
               MA_TTS_BACKEND="fake", MA_DESKTOP_PARENT_PID=str(os.getpid()))
    env.pop("MA_API_TOKEN", None)
    log_path = os.path.join(data, "sidecar.log")
    with open(log_path, "wb") as log:
        proc = subprocess.Popen([a.binary, "--host", "127.0.0.1", "--port", str(a.port)], env=env,
                                stdout=log, stderr=subprocess.STDOUT, cwd=data)
        base = f"http://127.0.0.1:{a.port}"
        t0 = time.monotonic()
        ok = False
        try:
            while time.monotonic() - t0 < a.timeout:
                if proc.poll() is not None:
                    break
                try:
                    health = get(f"{base}/api/health")
                    config = get(f"{base}/api/config")
                    print(f"health after {time.monotonic() - t0:.1f}s: ok={health.get('ok')} version={health.get('version')}")
                    print(f"config: {json.dumps(config)}")
                    ok = True
                    break
                except Exception:  # noqa: BLE001
                    time.sleep(0.5)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
    if not ok:
        print("smoke test FAILED; sidecar output:", file=sys.stderr)
        with open(log_path, encoding="utf-8", errors="replace") as f:
            sys.stderr.write(f.read()[-6000:])
        return 1
    print("smoke test passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())

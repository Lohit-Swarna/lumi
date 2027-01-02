#!/usr/bin/env python3
"""Smoke test of a built Lumi app (CI and local builds), headless where possible.

1. Native messaging host: start the executable the way Chrome does (`<exe> chrome-extension://<id>/`)
   and exchange framed messages (4-byte little-endian length + JSON): `ping` must answer `pong` with
   the app version, and an unknown request an `error`. No window is opened in this mode.
2. With `--launch`: start the app itself (on Linux under Xvfb, see the workflow) with a throw-away
   home folder, wait until it is up, and check that it wrote what the extension needs:
   `<data dir>/ai.lumi.desktop/engine.json` (0600 on Unix) and the browser host manifests.

Usage: smoke-test.py <path to the lumi executable> [--launch] [--seconds 40] [--version X.Y.Z]
Exit code 0 = pass. Prints what it checked.
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

EXT_ORIGIN = "chrome-extension://klbndfjoggjdgiooooogknmpppallaie/"


def frame(obj: dict) -> bytes:
    data = json.dumps(obj).encode()
    return struct.pack("<I", len(data)) + data


def unframe_all(raw: bytes) -> list[dict]:
    out, i = [], 0
    while i + 4 <= len(raw):
        (n,) = struct.unpack("<I", raw[i:i + 4])
        out.append(json.loads(raw[i + 4:i + 4 + n]))
        i += 4 + n
    return out


def check_host(exe: Path, version: str | None, env: dict[str, str]) -> None:
    req = frame({"type": "ping"}) + frame({"type": "nope"})
    p = subprocess.run([str(exe), EXT_ORIGIN], input=req, capture_output=True, timeout=30, env=env)
    msgs = unframe_all(p.stdout)
    print(f"native host: exit {p.returncode}, replies {msgs}")
    assert p.returncode == 0, p.stderr.decode(errors="replace")
    assert len(msgs) == 2, msgs
    assert msgs[0]["type"] == "pong", msgs
    if version:
        assert msgs[0]["app_version"] == version, (msgs[0], version)
    assert msgs[1]["type"] == "error", msgs


def data_dir(home: Path) -> Path:
    system = platform.system()
    if system == "Darwin":
        return home / "Library" / "Application Support" / "ai.lumi.desktop"
    if system == "Windows":
        return home / "AppData" / "Roaming" / "ai.lumi.desktop"
    return home / ".local" / "share" / "ai.lumi.desktop"


def manifest_paths(home: Path) -> list[Path]:
    system = platform.system()
    name = "ai.lumi.desktop.json"
    if system == "Darwin":
        base = home / "Library" / "Application Support"
        return [base / "Google" / "Chrome" / "NativeMessagingHosts" / name, base / "Microsoft Edge" / "NativeMessagingHosts" / name]
    if system == "Windows":
        return [data_dir(home) / name]
    return [home / ".config" / "google-chrome" / "NativeMessagingHosts" / name,
            home / ".config" / "BraveSoftware" / "Brave-Browser" / "NativeMessagingHosts" / name]


def tail(path: Path, n: int = 4000) -> str:
    """What Lumi wrote to its output file: the start (where a panic says what went wrong) and the end."""
    try:
        text = path.read_bytes().decode(errors="replace")
    except OSError as e:
        return f"(no output: {e})"
    if len(text) <= 2 * n:
        return text
    return f"{text[:n]}\n[... {len(text) - 2 * n} characters ...]\n{text[-n:]}"


def diagnose(home: Path, proc: subprocess.Popen, log: Path) -> str:
    """What the app left behind, to tell "never got to setup" from "wrote elsewhere"."""
    lines = [f"Lumi is {'still running' if proc.poll() is None else f'stopped ({proc.returncode})'}",
             f"files under {home}:"]
    found = sorted(str(p.relative_to(home)) for p in home.rglob("*") if p.is_file())
    lines += [f"  {f}" for f in found[:80]] or ["  (none)"]
    lines += ["Lumi's output:", tail(log)]
    if platform.system() == "Windows" and proc.poll() is None:
        lines += windows_diagnosis(proc.pid)
    return "\n".join(lines)


def run_quiet(cmd: list[str], timeout: int = 120) -> str:
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout)
        return (p.stdout + p.stderr).decode(errors="replace")
    except (OSError, subprocess.TimeoutExpired) as e:
        return f"{cmd[0]}: {e}"


def windows_diagnosis(pid: int) -> list[str]:
    """Is the WebView up, and where is the main thread waiting? (stacks via cdb, if installed)"""
    lines = ["processes:"]
    for image in ("lumi.exe", "msedgewebview2.exe", "lumi-api*"):
        lines.append(run_quiet(["tasklist", "/fi", f"imagename eq {image}"]).strip())
    kits = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Windows Kits" / "10" / "Debuggers" / "x64"
    cdb = kits / "cdb.exe"
    if cdb.exists():
        out = run_quiet([str(cdb), "-pv", "-p", str(pid), "-c", "~0kn 60; ~*kn 12; qd"], timeout=180)
        keep = [l for l in out.splitlines() if l.strip() and not l.startswith(("Symbol search path", "*** WARNING"))]
        lines.append("thread stacks (cdb):")
        lines += keep[-400:]
    else:
        lines.append(f"no debugger at {cdb}")
    return lines


def check_launch(exe: Path, seconds: int, base_env: dict[str, str]) -> None:
    home = Path(tempfile.mkdtemp(prefix="lumi-smoke-"))
    env = dict(base_env)
    env.update({"HOME": str(home), "USERPROFILE": str(home), "APPDATA": str(home / "AppData" / "Roaming"),
                "LOCALAPPDATA": str(home / "AppData" / "Local"), "XDG_CONFIG_HOME": str(home / ".config"),
                "XDG_DATA_HOME": str(home / ".local" / "share"), "XDG_CACHE_HOME": str(home / ".cache")})
    env.pop("APPIMAGE", None)
    # A real profile has these folders. Windows resolves its known folders (where Tauri puts the
    # app's config and data) through USERPROFILE and fails for folders that do not exist.
    for d in (home / "AppData" / "Roaming", home / "AppData" / "Local", home / ".config", home / ".local" / "share"):
        d.mkdir(parents=True, exist_ok=True)
    # Lumi's output goes to a file, not a pipe: nobody reads a pipe while we wait, and once its small
    # buffer (a few KB on Windows) is full, Lumi blocks on its next write and never reaches setup.
    log = Path(tempfile.mkdtemp(prefix="lumi-smoke-log-")) / "lumi-output.txt"
    log_file = open(log, "wb")
    proc = subprocess.Popen([str(exe), "--background"], env=env, stdout=log_file, stderr=subprocess.STDOUT)
    log_file.close()
    engine = data_dir(home) / "engine.json"
    deadline = time.time() + seconds
    try:
        while time.time() < deadline and not engine.exists():
            if proc.poll() is not None:
                raise AssertionError(f"Lumi exited early with {proc.returncode}:\n{tail(log)}")
            time.sleep(0.5)
        if not engine.exists():
            raise AssertionError(f"{engine} was not written within {seconds} s\n" + diagnose(home, proc, log))
        info = json.loads(engine.read_text())
        print(f"engine.json: port {info.get('port')}, pid {info.get('pid')}, version {info.get('app_version')}, "
              f"extension token {'present' if info.get('extension_token') else 'MISSING'}")
        assert info.get("extension_token"), info
        assert int(info.get("pid") or 0) > 0, info  # an AppImage runs Lumi as a child of its runtime
        if os.name == "posix":
            mode = stat.S_IMODE(engine.stat().st_mode)
            assert mode == 0o600, oct(mode)
        time.sleep(2)  # the manifests are written on a background thread
        for m in manifest_paths(home):
            assert m.exists(), f"missing {m}"
            doc = json.loads(m.read_text())
            assert doc["name"] == "ai.lumi.desktop" and EXT_ORIGIN in doc["allowed_origins"], doc
            print(f"host manifest: {m}")
        assert proc.poll() is None, "Lumi stopped by itself"
        print("app ran headless and published engine.json and the host manifests")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
        shutil.rmtree(home, ignore_errors=True)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("exe", type=Path)
    ap.add_argument("--launch", action="store_true")
    ap.add_argument("--seconds", type=int, default=40)
    ap.add_argument("--version")
    a = ap.parse_args()
    exe = a.exe.resolve()
    assert exe.exists(), exe
    env = dict(os.environ)
    check_host(exe, a.version, env)
    if a.launch:
        check_launch(exe, a.seconds, env)
    print("SMOKE TEST PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())

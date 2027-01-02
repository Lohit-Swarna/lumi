"""Lumi desktop sidecar entry point.

Frozen with PyInstaller into ``lumi-api-<target-triple>`` and started by the Tauri app.
It runs the FastAPI backend (``app.main:app`` from services/api) with uvicorn on the given
host/port. Configuration is read from ``MA_*`` environment variables, which the desktop app sets
(MA_DATA_DIR, MA_FRONTEND_DIST, MA_OLLAMA_URL, MA_SEARXNG_URL, ...).

Extra behaviour for the desktop:
- ``--check`` imports the application and exits (used by the build script as a smoke test).
- ``MA_DESKTOP_WATCH_STDIN=1``: the desktop app keeps a pipe on our stdin; when it reaches EOF
  (the app exited or crashed, even with SIGKILL) the server exits.
- ``MA_DESKTOP_PARENT_PID``: fallback, the server exits once that process is gone.
  Both make sure a crashed or force-killed desktop app never leaves an orphaned backend holding
  the port. (A PyInstaller one-file executable runs Python in a child of the bootloader, so
  killing the bootloader alone would orphan it.)
"""
from __future__ import annotations

import argparse
import multiprocessing
import os
import sys
import threading
import time

RESTART_EXIT_CODE = 75  # keep in step with services/api/app/api/support.py and src-tauri/src/sidecar.rs

def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return True
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            code = wintypes.DWORD()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    # A killed parent that nobody has reaped yet is a zombie: treat it as gone (Linux).
    try:
        with open(f"/proc/{pid}/stat", "rb") as f:
            state = f.read().rsplit(b")", 1)[1].split()[0]
        return state not in (b"Z", b"X")
    except (OSError, IndexError):
        return True


def _exit_now(reason: str) -> None:
    # stdout/stderr are pipes read by the desktop app; once it is gone, writing to them raises
    # BrokenPipeError, which must not stop us from exiting.
    try:
        sys.stderr.write(f"lumi-api: {reason}, exiting\n")
        sys.stderr.flush()
    except Exception:  # noqa: BLE001
        pass
    finally:
        os._exit(0)


def _watch_parent(pid: int, interval: float = 2.0) -> None:
    def run() -> None:
        while True:
            time.sleep(interval)
            if not _pid_alive(pid):
                _exit_now(f"parent process {pid} is gone")

    threading.Thread(target=run, name="parent-watchdog", daemon=True).start()


def _watch_stdin() -> None:
    def run() -> None:
        try:
            while sys.stdin.buffer.read(4096):
                pass
        except (OSError, ValueError):
            pass
        _exit_now("the desktop app closed the pipe")

    if sys.stdin is not None:
        threading.Thread(target=run, name="stdin-watchdog", daemon=True).start()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="lumi-api", description="Lumi engine (desktop sidecar)")
    p.add_argument("--host", default=os.environ.get("MA_HOST", "127.0.0.1"))
    p.add_argument("--port", type=int, default=int(os.environ.get("MA_PORT", "8000")))
    p.add_argument("--log-level", default=os.environ.get("MA_LOG_LEVEL", "info").lower())
    p.add_argument("--check", action="store_true", help="import the app and exit")
    p.add_argument("--check-stt", action="store_true",
                   help="also import faster-whisper/ctranslate2 (local speech recognition) and exit")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    os.environ.setdefault("MA_PORT", str(args.port))
    os.environ.setdefault("MA_PUBLIC_BASE_URL", f"http://{args.host}:{args.port}")

    parent = os.environ.get("MA_DESKTOP_PARENT_PID", "").strip()
    if parent.isdigit():
        _watch_parent(int(parent))
    if os.environ.get("MA_DESKTOP_WATCH_STDIN") == "1" and not args.check:
        _watch_stdin()

    import uvicorn
    from app.main import app  # noqa: E402  (imported after the environment is final)

    if args.check or args.check_stt:
        print("lumi-api: import ok")
        if args.check_stt:
            import ctranslate2
            import faster_whisper

            print(f"lumi-api: faster-whisper {faster_whisper.__version__}, "
                  f"ctranslate2 {ctranslate2.__version__} ok")
        return 0

    config = uvicorn.Config(app, host=args.host, port=args.port, log_level=args.log_level,
                            proxy_headers=False, server_header=False)
    server = uvicorn.Server(config)
    restart = threading.Event()

    def request_restart() -> None:
        # "Restart Lumi's engine" (dashboard Help page): shut down cleanly, then exit with RESTART_EXIT_CODE,
        # which the desktop app answers by starting the engine again without counting it as a crash.
        restart.set()
        server.should_exit = True

    app.state.request_restart = request_restart
    server.run()
    return RESTART_EXIT_CODE if restart.is_set() else 0


if __name__ == "__main__":
    multiprocessing.freeze_support()
    sys.exit(main())

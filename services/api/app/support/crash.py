"""Opt-in crash reports (docs/support/crash-reports.md).

When Lumi's engine hits an error nobody handled, it writes a small JSON file to
``<data dir>/crash-reports/``. The desktop app writes the same kind of file when it panics or when the
engine stops unexpectedly. Nothing is sent: the dashboard shows the report, and the person chooses to post
it as a GitHub issue they submit themselves, copy it, or delete it.

What a report holds: Lumi's version, the operating system and processor type, the error's type, and the
code locations (file, line, function) that led to it. What it never holds: error messages from the engine
(they can quote what was said), transcripts, notes, audio, names, meeting links, settings or tokens.
Paths are shortened to the code's own folders and scrubbed (``redact.scrub``).

Only ``"off"`` stops recording. ``"not_asked"`` (the default) records, so Lumi can ask once after the first
crash; ``"on"`` records and offers each report. Reports older than 30 days, or beyond the newest 20, are
deleted.
"""
from __future__ import annotations

import faulthandler
import json
import os
import platform
import re
import secrets
import sys
import threading
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterable
from urllib.parse import urlencode

from .redact import scrub, short_path

SCHEMA = 1
MAX_REPORTS = 20
MAX_AGE_DAYS = 30
MAX_FRAMES = 30
ISSUE_URL_LIMIT = 7000  # GitHub refuses very long new-issue links; stay well under ~8 KB
DEDUPE_WINDOW = timedelta(hours=24)
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
FAULT_FILE = "engine-fault.log"
OFF_MARKER = ".off"  # read by the desktop app (src-tauri/src/crash.rs)

KIND_TEXT = {
    "exception": "Lumi's engine ran into an error it didn't expect",
    "native": "Lumi's engine closed suddenly",
    "panic": "The Lumi app ran into an error it didn't expect",
    "engine_exit": "Lumi's engine stopped unexpectedly",
}
SOURCE_TEXT = {"engine": "engine", "desktop": "desktop app"}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse(ts: str) -> datetime | None:
    try:
        return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def os_name() -> str:
    return {"darwin": "macOS", "win32": "Windows", "linux": "Linux"}.get(sys.platform, sys.platform)


def os_version() -> str:
    try:
        if sys.platform == "darwin":
            return platform.mac_ver()[0] or platform.release()
        if sys.platform == "win32":
            v = platform.version()  # 10.0.22631 -> build 22000+ is Windows 11
            build = int(v.split(".")[2]) if v.count(".") >= 2 else 0
            return f"{'11' if build >= 22000 else platform.release()} (build {build})" if build else platform.release()
        return platform.release()
    except Exception:  # noqa: BLE001
        return ""


def frames_from_traceback(tb: Iterable[traceback.FrameSummary]) -> list[str]:
    out = [f"{short_path(f.filename)}:{f.lineno} in {f.name}" for f in tb]
    if len(out) > MAX_FRAMES:
        out = out[:5] + [f"... {len(out) - MAX_FRAMES} more ..."] + out[-(MAX_FRAMES - 5):]
    return [scrub(line) for line in out]


_FAULT_FRAME = re.compile(r'File "(.+)", line (\d+) in (\S+)')
_FAULT_TITLE = re.compile(r"Fatal Python error: (.+)")


def parse_fault_log(text: str) -> tuple[str, list[str]] | None:
    """The ``faulthandler`` output of a hard crash (a crash inside a native library) -> (error, frames of the
    thread that crashed). ``None`` when the text holds no crash."""
    title = _FAULT_TITLE.search(text)
    if not title:
        return None
    # the crashing thread comes first ("Current thread ..."), each frame most recent first
    frames: list[str] = []
    started = False
    for line in text.splitlines():
        if line.startswith(("Current thread", "Thread ")):
            if started:
                break
            started = True
            continue
        m = _FAULT_FRAME.search(line)
        if m and started:
            frames.append(f"{short_path(m.group(1))}:{m.group(2)} in {m.group(3)}")
    frames.reverse()  # same order as a Python traceback: outermost first
    return scrub(title.group(1).strip())[:120], [scrub(f) for f in frames[-MAX_FRAMES:]]


class CrashStore:
    """Crash report files in one folder. Safe to use from any thread; never raises to its caller."""

    def __init__(self, directory: Path, *, engine_version: str, app_version: str = "",
                 enabled: Callable[[], bool] = lambda: True):
        self.dir = Path(directory)
        self.engine_version = engine_version
        self.app_version = app_version or os.environ.get("LUMI_APP_VERSION", "")
        self.enabled = enabled
        self._lock = threading.Lock()
        self._fault_fh = None

    # ------------------------------------------------------------------ writing
    def _base(self, source: str, kind: str) -> dict[str, Any]:
        now = _now()
        return {
            "schema": SCHEMA,
            "id": f"{now.strftime('%Y%m%dT%H%M%SZ')}-{source}-{secrets.token_hex(3)}",
            "created_at": _iso(now),
            "last_seen_at": _iso(now),
            "count": 1,
            "state": "new",
            "source": source,
            "kind": kind,
            "app_version": self.app_version,
            "engine_version": self.engine_version,
            "os": os_name(),
            "os_version": scrub(os_version()),
            "arch": platform.machine() or "",
            "python": platform.python_version(),
            "error_type": "",
            "message": "",
            "where": "",
            "stack": [],
            "during": "",
            "thread": "",
        }

    def record_exception(self, exc: BaseException, *, during: str = "", thread: str = "") -> dict[str, Any] | None:
        """Save a report for an exception nobody handled. The exception's message is left out on purpose."""
        try:
            if not self._enabled():
                return None
            r = self._base("engine", "exception")
            r["error_type"] = type(exc).__qualname__
            r["stack"] = frames_from_traceback(traceback.extract_tb(exc.__traceback__))
            r["where"] = r["stack"][-1] if r["stack"] else ""
            cause = exc.__cause__ or exc.__context__
            if cause is not None and not exc.__suppress_context__:
                r["caused_by"] = type(cause).__qualname__
            r["during"] = scrub(during)[:160]
            r["thread"] = scrub(thread)[:60]
            return self._save(r)
        except Exception:  # noqa: BLE001 - a crash reporter must never crash
            return None

    def record_fault_log(self, text: str) -> dict[str, Any] | None:
        try:
            parsed = parse_fault_log(text)
            if not parsed or not self._enabled():
                return None
            title, frames = parsed
            r = self._base("engine", "native")
            r["error_type"] = title
            r["stack"] = frames
            r["where"] = frames[-1] if frames else ""
            return self._save(r)
        except Exception:  # noqa: BLE001
            return None

    def _enabled(self) -> bool:
        try:
            return bool(self.enabled())
        except Exception:  # noqa: BLE001
            return False

    def _save(self, report: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self.dir.mkdir(parents=True, exist_ok=True)
            same = self._same_recent(report)
            if same is not None:
                same["count"] = int(same.get("count", 1)) + 1
                same["last_seen_at"] = report["last_seen_at"]
                self._write(same)
                return same
            self._write(report)
            self._prune_locked()
            return report

    def _same_recent(self, report: dict[str, Any]) -> dict[str, Any] | None:
        cutoff = _now() - DEDUPE_WINDOW
        for r in self._read_all():
            created = _parse(r.get("created_at", ""))
            if (r.get("state") == "new" and created and created >= cutoff
                    and (r.get("source"), r.get("kind"), r.get("error_type"), r.get("where"))
                    == (report["source"], report["kind"], report["error_type"], report["where"])):
                return r
        return None

    def _write(self, report: dict[str, Any]) -> None:
        path = self.dir / f"{report['id']}.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, path)

    # ------------------------------------------------------------------ reading
    def _read_all(self) -> list[dict[str, Any]]:
        if not self.dir.is_dir():
            return []
        out = []
        for p in self.dir.glob("*.json"):
            try:
                r = json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(r, dict) and r.get("id") == p.stem and ID_RE.match(p.stem):
                out.append(r)
        out.sort(key=lambda r: r.get("created_at", ""), reverse=True)
        return out

    def sync(self) -> None:
        """Keep ``.off`` in the folder while the person has said no, so the desktop app (which can't read the
        settings) writes nothing either; delete whatever was kept."""
        try:
            marker = self.dir / OFF_MARKER
            if self._enabled():
                marker.unlink(missing_ok=True)
            else:
                with self._lock:
                    self._clear_locked()
                self.dir.mkdir(parents=True, exist_ok=True)
                marker.write_text("Crash reports are off in Lumi's settings.\n", encoding="utf-8")
        except OSError:
            pass

    def list(self) -> list[dict[str, Any]]:
        """Newest first. Reports the desktop app wrote are scrubbed again here, in case it missed something."""
        with self._lock:
            if not self._enabled():
                self._clear_locked()
                return []
            self._prune_locked()
            return [clean(r) for r in self._read_all()]

    def get(self, report_id: str) -> dict[str, Any] | None:
        if not ID_RE.match(report_id or ""):
            return None
        for r in self.list():
            if r["id"] == report_id:
                return r
        return None

    def set_state(self, report_id: str, state: str) -> dict[str, Any] | None:
        if state not in ("new", "sent", "kept"):
            raise ValueError("unknown state")
        with self._lock:
            for r in self._read_all():
                if r["id"] == report_id:
                    r["state"] = state
                    self._write(r)
                    return clean(r)
        return None

    def delete(self, report_id: str) -> bool:
        if not ID_RE.match(report_id or ""):
            return False
        with self._lock:
            p = self.dir / f"{report_id}.json"
            if p.is_file():
                p.unlink(missing_ok=True)
                return True
        return False

    def clear(self) -> int:
        with self._lock:
            return self._clear_locked()

    def _clear_locked(self) -> int:
        n = 0
        if self.dir.is_dir():
            for p in self.dir.glob("*.json"):
                p.unlink(missing_ok=True)
                n += 1
        return n

    def _prune_locked(self) -> None:
        cutoff = _now() - timedelta(days=MAX_AGE_DAYS)
        reports = self._read_all()
        for i, r in enumerate(reports):
            created = _parse(r.get("created_at", ""))
            if i >= MAX_REPORTS or created is None or created < cutoff:
                (self.dir / f"{r['id']}.json").unlink(missing_ok=True)

    # ------------------------------------------------------------------ hard crashes
    def collect_fault_log(self) -> dict[str, Any] | None:
        """Turn the fault log of the previous run (if it crashed) into a report, then empty it."""
        path = self.dir / FAULT_FILE
        try:
            text = path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""
        except OSError:
            return None
        report = self.record_fault_log(text) if text.strip() else None
        try:
            if path.is_file():
                path.unlink()
        except OSError:
            pass
        return report

    def enable_fault_log(self) -> None:
        """Write a traceback to the fault log if the process dies in native code (the next start reads it)."""
        if faulthandler.is_enabled():
            return  # someone else (a test runner, PYTHONFAULTHANDLER) already catches hard crashes
        try:
            self.dir.mkdir(parents=True, exist_ok=True)
            self._fault_fh = open(self.dir / FAULT_FILE, "w", encoding="utf-8")  # noqa: SIM115 - kept open
            faulthandler.enable(file=self._fault_fh, all_threads=True)
        except Exception:  # noqa: BLE001
            self._fault_fh = None

    def close(self) -> None:
        if self._fault_fh is not None:
            try:
                faulthandler.disable()
                self._fault_fh.close()
                (self.dir / FAULT_FILE).unlink(missing_ok=True)  # a clean exit leaves no fault log
            except Exception:  # noqa: BLE001
                pass
            self._fault_fh = None


def clean(report: dict[str, Any]) -> dict[str, Any]:
    """Keep only the known fields, scrubbed and bounded (reports from the desktop app included)."""
    def s(key: str, n: int) -> str:
        v = report.get(key, "")
        return scrub(str(v))[:n] if v else ""

    stack = report.get("stack") or []
    out = {
        "schema": SCHEMA,
        "id": str(report.get("id", "")),
        "created_at": s("created_at", 30),
        "last_seen_at": s("last_seen_at", 30) or s("created_at", 30),
        "count": max(1, int(report.get("count", 1) or 1)),
        "state": report.get("state") if report.get("state") in ("new", "sent", "kept") else "new",
        "source": report.get("source") if report.get("source") in SOURCE_TEXT else "engine",
        "kind": report.get("kind") if report.get("kind") in KIND_TEXT else "exception",
        "app_version": s("app_version", 40),
        "engine_version": s("engine_version", 40),
        "os": s("os", 30),
        "os_version": s("os_version", 60),
        "arch": s("arch", 30),
        "python": s("python", 20),
        "error_type": s("error_type", 120),
        # only the desktop app's own panic text can appear here (the engine never records messages)
        "message": s("message", 300) if report.get("source") == "desktop" else "",
        "where": s("where", 200),
        "stack": [scrub(str(f))[:200] for f in stack[:MAX_FRAMES + 1]] if isinstance(stack, list) else [],
        "during": s("during", 160),
        "thread": s("thread", 60),
    }
    if report.get("caused_by"):
        out["caused_by"] = s("caused_by", 120)
    if report.get("exit"):
        out["exit"] = s("exit", 80)
    return out


# ---------------------------------------------------------------------- what the person sees and sends
def summary(r: dict[str, Any]) -> str:
    text = KIND_TEXT.get(r.get("kind", ""), "Lumi ran into a problem")
    if r.get("error_type"):
        text += f" ({r['error_type']})"
    return text


def render(r: dict[str, Any], *, max_frames: int | None = None) -> str:
    """The report as the person reads it, word for word what the GitHub issue will contain."""
    lines = [f"**{summary(r)}.**", ""]
    if r.get("during"):
        lines.append(f"While: {r['during']}")
    if r.get("message"):
        lines.append(f"Message: {r['message']}")
    if r.get("exit"):
        lines.append(f"Exit: {r['exit']}")
    if r.get("caused_by"):
        lines.append(f"Caused by: {r['caused_by']}")
    if r.get("count", 1) > 1:
        lines.append(f"Happened {r['count']} times, last at {r.get('last_seen_at', '')}")
    if lines[-1] != "":
        lines.append("")
    stack = list(r.get("stack") or [])
    if max_frames is not None and len(stack) > max_frames:
        cut = len(stack) - max_frames
        stack = stack[:2] + [f"... {cut} lines left out to fit the link ..."] + stack[-(max_frames - 2):] if max_frames > 2 else stack[-max_frames:]
    if stack:
        lines += ["Where (outermost first):", "```", *stack, "```", ""]
    version = r.get("app_version") or "unknown"
    engine = f", engine {r['engine_version']}" if r.get("engine_version") else ""
    system = " ".join(x for x in (r.get("os"), r.get("os_version")) if x)
    lines += [
        f"- Lumi {version}{engine} ({SOURCE_TEXT.get(r.get('source', ''), 'engine')})",
        f"- {system or 'Unknown system'}, {r.get('arch') or 'unknown processor'}",
        f"- First seen {r.get('created_at', '')}",
        "",
        "No meeting content is in this report: no transcript, notes, audio, names, links or messages.",
    ]
    return "\n".join(lines)


def issue_url(r: dict[str, Any], repo: str) -> tuple[str, bool]:
    """A new-issue link on GitHub with the crash form filled in. The person reads it on GitHub and presses
    Submit themselves; nothing is sent before that. Returns (url, whole) where ``whole`` is False when the
    code locations had to be shortened to fit the link (the full text is on the Copy button)."""
    title = summary(r)[:120]
    version = r.get("app_version") or r.get("engine_version") or ""
    frames = len(r.get("stack") or [])
    max_frames: int | None = None
    while True:
        body = render(r, max_frames=max_frames)
        params = {"template": "crash_report.yml", "title": f"Crash: {title}", "report": body, "version": version}
        url = f"https://github.com/{repo}/issues/new?{urlencode(params)}"
        if len(url) <= ISSUE_URL_LIMIT or (max_frames is not None and max_frames <= 3):
            return url, max_frames is None
        max_frames = (frames if max_frames is None else max_frames) - 4
        max_frames = max(3, max_frames)


# ---------------------------------------------------------------------- hooks
def install_hooks(store: CrashStore) -> Callable[[], None]:
    """Record exceptions that reach the top of the main thread or any other thread. Returns an undo function."""
    prev_sys, prev_thread = sys.excepthook, threading.excepthook

    def sys_hook(t, e, tb):  # noqa: ANN001
        if not isinstance(e, (KeyboardInterrupt, SystemExit)):
            store.record_exception(e, thread="main")
        prev_sys(t, e, tb)

    def thread_hook(args):  # noqa: ANN001
        if args.exc_value is not None and not isinstance(args.exc_value, SystemExit):
            store.record_exception(args.exc_value, thread=args.thread.name if args.thread else "")
        prev_thread(args)

    sys.excepthook = sys_hook
    threading.excepthook = thread_hook

    def undo() -> None:
        if sys.excepthook is sys_hook:
            sys.excepthook = prev_sys
        if threading.excepthook is thread_hook:
            threading.excepthook = prev_thread
    return undo


def asyncio_handler(store: CrashStore):  # noqa: ANN201
    """For ``loop.set_exception_handler``: background tasks that failed with nobody waiting for them."""
    def handler(loop, context):  # noqa: ANN001
        exc = context.get("exception")
        if isinstance(exc, Exception):
            task = context.get("task") or context.get("future")
            name = task.get_name() if hasattr(task, "get_name") else ""
            store.record_exception(exc, during="a background task", thread=name)
        loop.default_exception_handler(context)
    return handler


def during_from_scope(scope: dict[str, Any]) -> str:
    """``POST /api/meetings/{meeting_id}/ask``: the route's pattern, never the ids or the query."""
    route = scope.get("route")
    path = getattr(route, "path", None) or getattr(route, "path_format", None)
    if not path:
        path = scope.get("path", "")
        for name, value in (scope.get("path_params") or {}).items():
            if value:
                path = path.replace(str(value), "{" + str(name) + "}")
    method = scope.get("method", "WS" if scope.get("type") == "websocket" else "")
    return f"{method} {path}".strip()


class CrashCaptureMiddleware:
    """ASGI middleware: an exception that escapes a request handler is recorded, then re-raised unchanged."""

    def __init__(self, app, get_store: Callable[[], CrashStore | None]):  # noqa: ANN001
        self.app = app
        self.get_store = get_store

    async def __call__(self, scope, receive, send):  # noqa: ANN001
        if scope.get("type") not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        try:
            await self.app(scope, receive, send)
        except Exception as e:
            store = self.get_store()
            if store is not None:
                store.record_exception(e, during=during_from_scope(scope))
            raise

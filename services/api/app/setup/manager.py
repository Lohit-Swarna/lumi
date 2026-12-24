"""First-run setup: the app downloads its models itself (``/api/setup/*``).

Components (see ``models.json``): ``llm`` and ``whisper`` depend on the profile (``standard`` or
``light``), ``embedding`` and ``voice`` are fixed, ``vad`` (Silero, shipped with faster-whisper) and
``runtime`` (the bundled llama-server) are part of the installation and are only checked.

Downloads are streamed to ``<file>.part`` and resumed with HTTP ``Range`` requests after an
interruption, checked (size against the manifest or ``Content-Length``, SHA-256 against the manifest
or the hash recorded on the first download in ``lock.json``) and then renamed into place atomically.
At most ``download_concurrency`` (2) files download at once; progress events are throttled to about
four per second per component. ``MA_MODEL_MIRROR`` replaces ``https://huggingface.co`` for
corporate mirrors that copy its URL layout.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import os
import shutil
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable

import httpx

log = logging.getLogger(__name__)

MANIFEST_PATH = Path(__file__).with_name("models.json")
COMPONENT_IDS = ("llm", "embedding", "whisper", "voice", "vad", "runtime")
PROFILES = ("standard", "light")
DISK_MARGIN_BYTES = 256 * 1024 * 1024
PROGRESS_INTERVAL_S = 0.25
CHUNK = 1024 * 1024
GiB = 1024 ** 3


class SetupError(RuntimeError):
    pass


class Cancelled(Exception):
    pass


def load_manifest(path: Path = MANIFEST_PATH) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def total_ram_bytes() -> int | None:
    try:
        return int(os.sysconf("SC_PAGE_SIZE")) * int(os.sysconf("SC_PHYS_PAGES"))
    except (AttributeError, ValueError, OSError):
        pass
    try:  # pragma: no cover - Windows
        import ctypes

        class MemoryStatus(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
        st = MemoryStatus()
        st.dwLength = ctypes.sizeof(MemoryStatus)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):  # type: ignore[attr-defined]
            return int(st.ullTotalPhys)
    except Exception:  # noqa: BLE001
        pass
    return None


def auto_profile() -> str:
    ram = total_ram_bytes()
    return "light" if ram is not None and ram < 12 * GiB else "standard"


@dataclass
class FileSpec:
    component: str
    variant: str
    name: str
    url: str
    dest: Path
    rel: str  # path relative to the models folder (key in lock.json)
    size: int | None
    size_exact: bool
    sha256: str | None
    role: str = ""  # "mmproj": the vision projector of a vision-language model (llama-server --mmproj)


class SetupManager:
    def __init__(self, settings, bus=None, *, manifest: dict[str, Any] | None = None,  # noqa: ANN001
                 transport: httpx.AsyncBaseTransport | None = None,
                 runtime_binary: Callable[[], str | None] | None = None,
                 vad_ready: Callable[[], bool] | None = None,
                 required: Callable[[], Iterable[str]] | None = None,
                 disk_free: Callable[[Path], int] | None = None,
                 retries: int = 3, retry_delay_s: float = 1.0):
        self.settings = settings
        self.bus = bus
        self.manifest = manifest or load_manifest()
        self.transport = transport
        self.runtime_binary = runtime_binary or (lambda: None)
        self.vad_ready = vad_ready or _silero_present
        self.required_fn = required or (lambda: COMPONENT_IDS)
        self.disk_free = disk_free or (lambda p: shutil.disk_usage(p).free)
        self.retries = retries
        self.retry_delay_s = retry_delay_s
        self.dir: Path = Path(settings.data_dir) / "models"
        self._live: dict[str, dict[str, Any]] = {}  # status of components being installed
        self._task: asyncio.Task | None = None
        self._last_emit: dict[str, float] = {}
        self._listeners: list[Callable[[], Any]] = []
        self._file_bytes: dict[str, int] = {}
        self._client: httpx.AsyncClient | None = None

    # ------------------------------------------------------------------ profile and paths
    @property
    def base_url(self) -> str:
        return (self.settings.model_mirror or self.manifest.get("hf_base") or "https://huggingface.co").rstrip("/")

    def _state_file(self) -> Path:
        return self.dir / "setup.json"

    def _read_state(self) -> dict[str, Any]:
        try:
            return json.loads(self._state_file().read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _write_state(self, **values: Any) -> None:
        state = {**self._read_state(), **values}
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self._state_file().with_suffix(".tmp")
        tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
        os.replace(tmp, self._state_file())

    @property
    def profile(self) -> str:
        if self.settings.model_profile in PROFILES:
            return self.settings.model_profile
        stored = self._read_state().get("profile")
        return stored if stored in PROFILES else auto_profile()

    def set_profile(self, profile: str) -> None:
        if profile not in PROFILES:
            raise ValueError(f"unknown profile {profile!r}")
        self._write_state(profile=profile)

    def variant_for(self, cid: str, profile: str | None = None) -> str | None:
        comp = self.manifest["components"].get(cid, {})
        variants = comp.get("variants") or {}
        if not variants:
            return None
        chosen = self.manifest["profiles"].get(profile or self.profile, {}).get(cid)
        return chosen if chosen in variants else next(iter(variants))

    def files(self, cid: str, variant: str | None = None) -> list[FileSpec]:
        comp = self.manifest["components"][cid]
        variant = variant or self.variant_for(cid)
        if variant is None:
            return []
        v = comp["variants"][variant]
        out = []
        for f in v["files"]:
            url = f.get("url") or f"{self.base_url}/{f['repo']}/resolve/{f.get('revision', 'main')}/{f['path']}"
            rel = f"{v['dir']}/{f['name']}"
            out.append(FileSpec(cid, variant, f["name"], url, self.dir / v["dir"] / f["name"], rel,
                                f.get("size"), bool(f.get("size_exact")), (f.get("sha256") or None),
                                str(f.get("role") or "")))
        return out

    def _variant_ready(self, cid: str, variant: str) -> bool:
        return all(self._file_ready(f) for f in self.files(cid, variant))

    def path_for(self, cid: str, variant: str | None = None) -> Path | None:
        """The installed main file (or folder, for whisper) of a component, or None."""
        comp = self.manifest["components"].get(cid, {})
        candidates = [variant] if variant else [self.variant_for(cid)] + [v for v in comp.get("variants", {})
                                                                          if v != self.variant_for(cid)]
        for v in candidates:
            if v and v in comp.get("variants", {}) and self._variant_ready(cid, v):
                files = [f for f in self.files(cid, v) if f.role != "mmproj"]
                return files[0].dest.parent if cid == "whisper" else files[0].dest
        return None

    def ready_variant(self, cid: str) -> str | None:
        """The variant :meth:`path_for` uses: the profile's when downloaded, else any downloaded one."""
        comp = self.manifest["components"].get(cid, {})
        chosen = self.variant_for(cid)
        for v in [chosen] + [v for v in comp.get("variants", {}) if v != chosen]:
            if v and v in comp.get("variants", {}) and self._variant_ready(cid, v):
                return v
        return None

    def llm_path(self) -> Path | None:
        return self.path_for("llm")

    def mmproj_path(self) -> Path | None:
        """The vision projector that belongs to the language model in use (None for text-only models)."""
        v = self.ready_variant("llm")
        if v is None:
            return None
        return next((f.dest for f in self.files("llm", v) if f.role == "mmproj"), None)

    def embedding_path(self) -> Path | None:
        return self.path_for("embedding")

    def voice_path(self) -> Path | None:
        return self.path_for("voice")

    def whisper_dir(self, name: str) -> Path | None:
        """A downloaded faster-whisper model folder for a model name ("small", "base"), or None."""
        variants = self.manifest["components"]["whisper"]["variants"]
        return self.path_for("whisper", name) if name in variants else None

    # ------------------------------------------------------------------ lock file (hashes recorded on first download)
    def _lock(self) -> dict[str, Any]:
        try:
            return json.loads((self.dir / "lock.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _record(self, spec: FileSpec, size: int, sha256: str) -> None:
        lock = self._lock()
        lock[spec.rel] = {"size": size, "sha256": sha256, "url": spec.url, "recorded_at": int(time.time())}
        tmp = self.dir / "lock.json.tmp"
        tmp.write_text(json.dumps(lock, indent=2, sort_keys=True), encoding="utf-8")
        os.replace(tmp, self.dir / "lock.json")

    def _file_ready(self, spec: FileSpec) -> bool:
        try:
            size = spec.dest.stat().st_size
        except OSError:
            return False
        if spec.size_exact and spec.size is not None:
            return size == spec.size
        recorded = self._lock().get(spec.rel)
        return size == recorded["size"] if isinstance(recorded, dict) and "size" in recorded else size > 0

    # ------------------------------------------------------------------ status
    def required(self) -> set[str]:
        return set(self.required_fn())

    def _component(self, cid: str) -> dict[str, Any]:
        comp = self.manifest["components"][cid]
        out: dict[str, Any] = {"id": cid, "name": comp["name"], "description": comp["description"],
                               "required": cid in self.required()}
        if comp.get("bundled"):
            out.update(technical_name=comp.get("technical_name", ""), license=comp.get("license", ""))
            if cid == "runtime":
                binary = self.runtime_binary()
                size = _size_of(binary)
                ok = bool(binary)
                out.update(size_bytes=size, downloaded_bytes=size if ok else 0, status="ready" if ok else "error",
                           **({} if ok else {"error": "The AI engine is missing from this installation. Reinstall Lumi."}))
            else:
                ok = self.vad_ready()
                out.update(size_bytes=0, downloaded_bytes=0, status="ready" if ok else "error",
                           **({} if ok else {"error": "Speech detection is missing from this installation."}))
            return out
        variant = self.variant_for(cid)
        v = comp["variants"][variant]
        files = self.files(cid, variant)
        out.update(variant=variant, technical_name=v.get("technical_name", ""), license=v.get("license", ""))
        live = self._live.get(cid)
        if live is not None and live.get("variant") == variant:
            out.update(size_bytes=live["size_bytes"], downloaded_bytes=live["downloaded_bytes"], status=live["status"])
            if live.get("error"):
                out["error"] = live["error"]
            return out
        size = sum(self._expected_size(f) for f in files)
        done = sum(self._expected_size(f) if self._file_ready(f) else _size_of(_part(f.dest)) for f in files)
        ready = all(self._file_ready(f) for f in files)
        out.update(size_bytes=size, downloaded_bytes=size if ready else done, status="ready" if ready else "missing")
        if not ready:
            # an earlier (text-only) model is still on disk: it keeps working; the profile's model is offered
            # as an upgrade ("upgrade"), downloaded by POST /api/setup/install
            installed = self.ready_variant(cid)
            if installed and installed != variant and comp["variants"][installed].get("legacy"):
                iv = comp["variants"][installed]
                isize = sum(_size_of(f.dest) for f in self.files(cid, installed))
                out.update(variant=installed, technical_name=iv.get("technical_name", ""), license=iv.get("license", ""),
                           size_bytes=isize, downloaded_bytes=isize, status="ready",
                           upgrade={"variant": variant, "technical_name": v.get("technical_name", ""),
                                    "size_bytes": size, "downloaded_bytes": done})
        return out

    def _expected_size(self, spec: FileSpec) -> int:
        if self._file_ready(spec):
            return _size_of(spec.dest)
        recorded = self._lock().get(spec.rel)
        if isinstance(recorded, dict) and recorded.get("size"):
            return int(recorded["size"])
        return int(self._file_bytes.get(spec.rel) or spec.size or 0)

    def components(self) -> list[dict[str, Any]]:
        return [self._component(c) for c in COMPONENT_IDS if c in self.manifest["components"]]

    def ready(self, comps: list[dict[str, Any]] | None = None) -> bool:
        comps = comps if comps is not None else self.components()
        return all(c["status"] == "ready" for c in comps if c["required"])

    def status(self) -> dict[str, Any]:
        comps = self.components()
        try:
            self.dir.mkdir(parents=True, exist_ok=True)
            free = int(self.disk_free(self.dir))
        except OSError:
            free = 0
        return {"ready": self.ready(comps), "profile": self.profile, "disk_free_bytes": free,
                "installing": self.installing, "components": comps}

    def about(self) -> list[dict[str, Any]]:
        """Technical names and licences of every downloadable or bundled component (the About screen)."""
        out = []
        for cid, comp in self.manifest["components"].items():
            if comp.get("bundled"):
                out.append({"id": cid, "technical_name": comp.get("technical_name"), "license": comp.get("license")})
            for vid, v in (comp.get("variants") or {}).items():
                out.append({"id": cid, "variant": vid, "technical_name": v.get("technical_name"),
                            "license": v.get("license"), "homepage": v.get("homepage")})
        return out

    @property
    def installing(self) -> bool:
        return self._task is not None and not self._task.done()

    def on_done(self, fn: Callable[[], Any]) -> None:
        self._listeners.append(fn)

    # ------------------------------------------------------------------ install / cancel
    def install(self, components: list[str] | None = None, profile: str | None = None) -> list[str]:
        """Start downloading (in the background). Returns the components that will be installed."""
        if profile is not None:
            self.set_profile(profile)
        wanted = list(dict.fromkeys(components or [c for c in COMPONENT_IDS if c in self.required()]))
        unknown = [c for c in wanted if c not in self.manifest["components"]]
        if unknown:
            raise ValueError(f"unknown component(s): {', '.join(unknown)}")
        if self.installing:
            raise SetupError("A download is already running")
        self._live.clear()
        self._task = asyncio.create_task(self._install(wanted), name="setup-install")
        return wanted

    async def cancel(self) -> bool:
        task = self._task
        if task is None or task.done():
            return False
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task
        return True

    async def wait(self, timeout: float | None = None) -> None:
        if self._task is not None:
            await asyncio.wait_for(asyncio.shield(self._task), timeout)

    async def _install(self, wanted: list[str]) -> None:
        downloadable: list[str] = []
        for cid in wanted:
            comp = self.manifest["components"][cid]
            if comp.get("bundled"):
                self._emit(self._component(cid), force=True)  # nothing to download; report ready/error
                continue
            variant = self.variant_for(cid)
            files = self.files(cid, variant)
            if all(self._file_ready(f) for f in files):
                self._emit(self._component(cid), force=True)
                continue
            self._live[cid] = {"variant": variant, "status": "queued", "size_bytes": sum(self._expected_size(f) for f in files),
                               "downloaded_bytes": sum(self._expected_size(f) if self._file_ready(f) else _size_of(_part(f.dest))
                                                       for f in files)}
            downloadable.append(cid)
            self._emit(self._component(cid), force=True)
        try:
            if downloadable:
                self._check_disk(downloadable)
                sem = asyncio.Semaphore(max(1, int(self.settings.download_concurrency)))
                async with httpx.AsyncClient(transport=self.transport, follow_redirects=True,
                                             timeout=httpx.Timeout(60.0, connect=20.0),
                                             headers={"User-Agent": self.settings.user_agent}) as client:
                    self._client = client
                    await asyncio.gather(*(self._install_component(cid, sem) for cid in downloadable))
        except asyncio.CancelledError:
            for cid in downloadable:
                live = self._live.get(cid)
                if live and live["status"] not in ("ready", "error"):
                    live.update(status="missing")
                    live.pop("error", None)
                    self._emit(self._component(cid), force=True)
            self._live.clear()
            self._publish("setup_done", {"ready": self.ready(), "cancelled": True})
            raise
        except SetupError as e:  # disk space
            for cid in downloadable:
                self._live[cid].update(status="error", error=str(e))
                self._emit(self._component(cid), force=True)
        self._live = {c: v for c, v in self._live.items() if v.get("status") == "error"}
        self._publish("setup_done", {"ready": self.ready()})
        for fn in self._listeners:
            try:
                res = fn()
                if asyncio.iscoroutine(res):
                    await res
            except Exception:  # noqa: BLE001
                log.exception("setup listener failed")

    def _check_disk(self, cids: list[str]) -> None:
        need = 0
        for cid in cids:
            for f in self.files(cid, self._live[cid]["variant"]):
                if not self._file_ready(f):
                    need += max(0, self._expected_size(f) - _size_of(_part(f.dest)))
        self.dir.mkdir(parents=True, exist_ok=True)
        free = int(self.disk_free(self.dir))
        if free < need + DISK_MARGIN_BYTES:
            raise SetupError(f"Not enough disk space: the download needs {_gb(need + DISK_MARGIN_BYTES)} free, "
                             f"only {_gb(free)} is available")

    async def _install_component(self, cid: str, sem: asyncio.Semaphore) -> None:
        live = self._live[cid]
        files = self.files(cid, live["variant"])
        progress = {f.rel: (self._expected_size(f) if self._file_ready(f) else _size_of(_part(f.dest))) for f in files}

        def update(spec: FileSpec, done: int, total: int | None) -> None:
            progress[spec.rel] = done
            if total:
                self._file_bytes[spec.rel] = total
            live["downloaded_bytes"] = sum(progress.values())
            live["size_bytes"] = max(sum(self._expected_size(f) for f in files), live["downloaded_bytes"])
            if live["status"] in ("queued",):
                live["status"] = "downloading"
                self._emit(self._component(cid), force=True)
            else:
                self._emit(self._component(cid))

        async def one(spec: FileSpec) -> None:
            if self._file_ready(spec):
                return
            async with sem:
                self._set(cid, "downloading")
                await self._download(spec, update, lambda: self._set(cid, "verifying"))
                if live["status"] == "verifying":
                    live["status"] = "downloading"

        try:
            await _all_or_nothing([one(f) for f in files])
        except SetupError as e:
            live.update(status="error", error=str(e))
            self._emit(self._component(cid), force=True)
            return
        except OSError as e:  # e.g. the disk filled up, or the folder is not writable
            live.update(status="error", error=f"cannot write the downloaded file: {e.strerror or type(e).__name__}")
            self._emit(self._component(cid), force=True)
            return
        except Exception as e:  # noqa: BLE001
            log.exception("download of %s failed", cid)
            live.update(status="error", error=f"download failed ({type(e).__name__})")
            self._emit(self._component(cid), force=True)
            return
        live.update(status="ready", downloaded_bytes=sum(_size_of(f.dest) for f in files))
        live.pop("error", None)
        self._emit(self._component(cid), force=True)

    def _set(self, cid: str, status: str) -> None:
        live = self._live.get(cid)
        if live is not None and live["status"] not in (status, "error"):
            live["status"] = status
            self._emit(self._component(cid), force=True)

    async def _download(self, spec: FileSpec, update, verifying) -> None:  # noqa: ANN001
        """Download one file to ``.part`` (resuming), verify it and move it into place."""
        part = _part(spec.dest)
        spec.dest.parent.mkdir(parents=True, exist_ok=True)
        recorded = self._lock().get(spec.rel)
        expected_hash = (spec.sha256 or (recorded.get("sha256") if isinstance(recorded, dict) else None) or "").lower() or None
        last_error = ""
        for attempt in range(self.retries + 1):
            if attempt:
                await asyncio.sleep(self.retry_delay_s * attempt)
            try:
                total = await self._fetch(spec, part, update)
            except httpx.HTTPError as e:  # connection lost: resume on the next attempt
                last_error = _network_error(e)
                log.info("download of %s interrupted (%s); resuming", spec.rel, last_error)
                continue
            verifying()
            size = _size_of(part)
            if total is not None and size != total:
                last_error = f"incomplete download ({size} of {total} bytes)"
                continue
            if spec.size_exact and spec.size is not None and size != spec.size:
                part.unlink(missing_ok=True)
                raise SetupError(f"{spec.name}: wrong size ({size} bytes, expected {spec.size})")
            digest = await asyncio.to_thread(_sha256, part)
            if expected_hash and digest != expected_hash:
                part.unlink(missing_ok=True)
                raise SetupError(f"{spec.name}: checksum mismatch (the file may be damaged or altered); "
                                 f"try again or use another mirror")
            os.replace(part, spec.dest)
            self._record(spec, size, digest)
            update(spec, size, size)
            return
        raise SetupError(f"{spec.name}: download failed ({last_error or 'network error'}); "
                         f"check the internet connection (or MA_MODEL_MIRROR) and try again")

    async def _fetch(self, spec: FileSpec, part: Path, update) -> int | None:  # noqa: ANN001
        """One HTTP request. Returns the full size of the file when the server said it."""
        assert self._client is not None
        offset = _size_of(part)
        headers = {"Range": f"bytes={offset}-"} if offset else {}
        async with self._client.stream("GET", spec.url, headers=headers) as r:
            if r.status_code == 416 and offset:  # nothing left to fetch: the part is complete (or bogus)
                total = _content_range_total(r.headers.get("content-range"))
                if total is not None and total != offset:
                    part.unlink(missing_ok=True)
                    raise httpx.TransportError("stale partial download")
                return total if total is not None else offset
            if r.status_code == 404:
                raise SetupError(f"{spec.name} was not found on the download server (HTTP 404)")
            if r.status_code in (401, 403):
                raise SetupError(f"the download server refused {spec.name} (HTTP {r.status_code})")
            if r.status_code >= 500 or r.status_code == 429:
                raise httpx.TransportError(f"HTTP {r.status_code}")
            if r.status_code not in (200, 206):
                raise SetupError(f"unexpected answer from the download server for {spec.name} (HTTP {r.status_code})")
            if r.status_code == 206:
                start = _content_range_start(r.headers.get("content-range"))
                if start != offset:
                    raise SetupError(f"the download server sent the wrong part of {spec.name}")
                total = _content_range_total(r.headers.get("content-range"))
                mode = "ab"
            else:  # 200: the server ignored the Range header, start over
                offset = 0
                length = r.headers.get("content-length")
                total = int(length) if length and length.isdigit() else None
                mode = "wb"
            if total is not None and spec.size_exact and spec.size is not None and total != spec.size:
                raise SetupError(f"{spec.name}: the server offers {total} bytes, expected {spec.size}")
            done = offset
            update(spec, done, total)
            with open(part, mode) as fh:
                async for chunk in r.aiter_bytes():  # as it arrives: a dropped connection keeps what came
                    fh.write(chunk)
                    done += len(chunk)
                    update(spec, done, total)
            return total

    # ------------------------------------------------------------------ events
    def _emit(self, component: dict[str, Any], force: bool = False) -> None:
        now = time.monotonic()
        cid = component["id"]
        if not force and now - self._last_emit.get(cid, 0.0) < PROGRESS_INTERVAL_S:
            return
        self._last_emit[cid] = now
        self._publish("setup_progress", component)

    def _publish(self, kind: str, data: Any) -> None:
        if self.bus is not None:
            self.bus.publish("", kind, data)


async def _all_or_nothing(coros: list) -> None:
    """Run the coroutines concurrently; on the first error cancel the others and raise it."""
    tasks = [asyncio.ensure_future(c) for c in coros]
    try:
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
        for t in done:
            if t.exception() is not None:
                raise t.exception()  # type: ignore[misc]
    finally:
        for t in tasks:
            if not t.done():
                t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


def _network_error(e: Exception) -> str:
    if isinstance(e, httpx.ProxyError):
        return "a proxy refused the connection"
    if isinstance(e, httpx.TimeoutException):
        return "the connection timed out"
    if isinstance(e, httpx.ConnectError):
        return "cannot connect to the download server"
    msg = str(e)
    return msg if msg.startswith("HTTP ") else f"connection lost ({type(e).__name__})"


def _part(dest: Path) -> Path:
    return dest.with_name(dest.name + ".part")


def _size_of(path: str | Path | None) -> int:
    if not path:
        return 0
    try:
        return Path(path).stat().st_size
    except OSError:
        return 0


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(CHUNK), b""):
            h.update(block)
    return h.hexdigest()


def _content_range_total(value: str | None) -> int | None:
    if not value or "/" not in value:
        return None
    total = value.rsplit("/", 1)[1].strip()
    return int(total) if total.isdigit() else None


def _content_range_start(value: str | None) -> int | None:
    try:
        return int(value.split()[1].split("-")[0])  # "bytes 100-199/200"
    except (AttributeError, IndexError, ValueError):
        return None


def _gb(n: int) -> str:
    return f"{n / GiB:.1f} GB"


def _silero_present() -> bool:
    try:
        import faster_whisper
        return any((Path(faster_whisper.__file__).parent / "assets").glob("silero*.onnx"))
    except Exception:  # noqa: BLE001
        return False

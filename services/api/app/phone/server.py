"""The phone listener: a small read-only app on the computer's network address, separate from the main API.

Routes (everything else is 404):

* ``GET /`` the phone page (``phone.html`` from the dashboard build) and ``GET /assets/*`` its files.
* ``POST /api/pair`` ``{"p": pairing_id, "c": sealed}``: the phone proves it scanned the code (the
  sealed hello opens only with the code's key) and gets its own device key back, sealed the same way.
* ``POST /api/rpc`` ``{"d": device_id, "c": sealed}``: one sealed read (``list``, ``meeting``,
  ``search``); the answer is sealed with the phone's key.

Only addresses of a local network may connect (private, link-local, loopback, and 100.64.0.0/10 as
used by Tailscale and similar private overlays); anything else gets 403.
"""
from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import logging
import os
import socket
import sys
import time
from pathlib import Path
from typing import Any

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Route

from ..security import LoginLimiter
from .crypto import SealError, b64e, seal, unseal
from .store import DEFAULT_PORT, PhoneStore
from .views import list_meetings, meeting_detail

log = logging.getLogger("lumi.phone")

MAX_BODY = 64 * 1024
CLOCK_SKEW_S = 300
SHARED_SPACE = ipaddress.ip_network("100.64.0.0/10")
ASSET_TYPES = {".js", ".css", ".woff2", ".woff", ".svg", ".png", ".ico"}
PAGE_HEADERS = {
    "Content-Security-Policy": ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                                "img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; "
                                "form-action 'none'; frame-ancestors 'none'"),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cache-Control": "no-cache",
}
API_HEADERS = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"}


def local_client(host: str | None) -> bool:
    if not host:
        return False
    try:
        ip = ipaddress.ip_address(host.split("%")[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_private or ip.is_loopback or ip.is_link_local or (ip.version == 4 and ip in SHARED_SPACE)


def lan_addresses() -> list[str]:
    """IPv4 addresses a phone on the same network can use, the one with the default route first."""
    found: list[str] = []
    # The address the default route would use (no packet is sent by connect() on a UDP socket).
    with contextlib.suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("10.254.254.254", 1))
        found.append(s.getsockname()[0])
    with contextlib.suppress(OSError):
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.append(info[4][0])
    out = []
    for a in found:
        ip = ipaddress.ip_address(a)
        if ip.is_loopback or ip.is_unspecified or not local_client(a) or a in out:
            continue
        out.append(a)
    return out


class _QuietServer(uvicorn.Server):
    """The main API's server owns the process signals; this one must not take them over."""

    @contextlib.contextmanager
    def capture_signals(self):  # noqa: ANN201
        yield

    def install_signal_handlers(self) -> None:  # uvicorn < 0.29
        return


class PhoneAccess:
    """On/off, pairing and the listener's lifecycle. One per engine (``app.state.phone``)."""

    def __init__(self, svc, dist: Path | None, host: str = "0.0.0.0", default_port: int = DEFAULT_PORT,  # noqa: ANN001
                 pair_ttl_s: float = 300.0, clock=time.time, available: bool = True,
                 unavailable_reason: str = ""):  # noqa: ANN001
        self.svc = svc
        self.dist = Path(dist) if dist else None
        self.host = host
        self.pair_ttl_s = pair_ttl_s
        self.clock = clock
        self.available = available
        self.unavailable_reason = unavailable_reason
        self.store = PhoneStore(svc.settings.data_dir, clock=clock, default_port=default_port)
        self.limiter = LoginLimiter(max_attempts=10, window_s=300.0)
        self.error = ""
        self._server: uvicorn.Server | None = None
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()

    # ------------------------------------------------------------------ status
    @property
    def running(self) -> bool:
        return bool(self._server and self._server.started and self._task and not self._task.done())

    def urls(self) -> list[str]:
        if not self.running:
            return []
        host = self.host
        if host in ("0.0.0.0", "", "::"):
            return [f"http://{a}:{self.store.port}/" for a in lan_addresses()]
        return [f"http://{host}:{self.store.port}/"]

    def status(self) -> dict[str, Any]:
        page = self.page_path() is not None
        return {"available": self.available, "reason": self.unavailable_reason, "enabled": self.store.enabled,
                "running": self.running, "port": self.store.port, "urls": self.urls(), "error": self.error,
                "page_ready": page, "devices": [d.public() for d in self.store.devices()]}

    def page_path(self) -> Path | None:
        if self.dist and (self.dist / "phone.html").is_file():
            return self.dist / "phone.html"
        return None

    # ------------------------------------------------------------------ lifecycle
    async def start_if_enabled(self) -> None:
        if self.available and self.store.enabled:
            await self.start()

    async def set_enabled(self, on: bool) -> None:
        if on and not self.available:
            raise ValueError(self.unavailable_reason or "Phone reading isn't available here")
        self.store.set_enabled(on)
        if on:
            await self.start()
        else:
            await self.stop()

    def _bind(self, port: int) -> socket.socket:
        family = socket.AF_INET6 if ":" in self.host else socket.AF_INET
        sock = socket.socket(family, socket.SOCK_STREAM)
        if sys.platform == "win32":
            sock.setsockopt(socket.SOL_SOCKET, getattr(socket, "SO_EXCLUSIVEADDRUSE", socket.SO_REUSEADDR), 1)
        else:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((self.host, port))
            sock.listen(64)
        except OSError:
            sock.close()
            raise
        sock.setblocking(False)
        return sock

    async def start(self) -> None:
        async with self._lock:
            if self.running:
                return
            self.error = ""
            try:
                sock = self._bind(self.store.port)
            except OSError:
                # The saved port is taken: use another one and remember it, so phones find it next time.
                try:
                    sock = self._bind(0)
                except OSError as e:
                    self.error = f"Couldn't open a port for phones ({e.strerror or e})"
                    log.warning("phone reading: %s", self.error)
                    return
            if sock.getsockname()[1] != self.store.port:
                self.store.set_port(sock.getsockname()[1])
            config = uvicorn.Config(build_app(self), log_level="warning", access_log=False, lifespan="off",
                                    proxy_headers=False, server_header=False, date_header=False)
            server = _QuietServer(config)
            self._server = server
            self._task = asyncio.create_task(server.serve(sockets=[sock]), name="phone-reading")
            for _ in range(200):
                if server.started or self._task.done():
                    break
                await asyncio.sleep(0.025)
            if not server.started:
                self.error = "The phone page didn't start"
                await self._stop_locked()
            else:
                log.info("phone reading on port %s", self.store.port)

    async def stop(self) -> None:
        async with self._lock:
            await self._stop_locked()

    async def _stop_locked(self) -> None:
        server, task = self._server, self._task
        self._server, self._task = None, None
        if server is not None:
            server.should_exit = True
        if task is not None:
            try:
                await asyncio.wait_for(task, timeout=5)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                task.cancel()
            except BaseException as e:  # noqa: BLE001 (uvicorn may exit with SystemExit on errors)
                log.warning("phone reading stopped with %r", e)

    # ------------------------------------------------------------------ pairing
    def new_pairing(self) -> dict[str, Any]:
        if not self.running:
            raise ValueError("Turn on phone reading first")
        urls = self.urls()
        if not urls:
            raise ValueError("This computer isn't on a network a phone can reach. Connect it to Wi-Fi and try again.")
        pid, key, expires = self.store.new_pairing(self.pair_ttl_s)
        links = [f"{u}#p={pid}.{b64e(key)}" for u in urls]
        return {"url": links[0], "urls": links, "expires_in": int(self.pair_ttl_s),
                "qr": qr_rows(links[0])}

    # ------------------------------------------------------------------ reads
    def handle(self, op: Any, args: Any) -> Any:
        db = self.svc.db
        args = args if isinstance(args, dict) else {}
        if op == "list":
            return {"meetings": list_meetings(db)}
        if op == "meeting":
            detail = meeting_detail(db, args.get("id"))
            if detail is None:
                raise LookupError("Meeting not found")
            return detail
        if op == "search":
            q = str(args.get("q") or "").strip()[:300]
            if not q:
                return {"query": "", "results": []}
            from ..services.meeting_search import search
            return search(db, q, 30)
        raise LookupError("Unknown request")


def qr_rows(text: str) -> list[str]:
    """The QR code as rows of "1" (dark) and "0" (light), without the quiet zone."""
    import segno
    qr = segno.make(text, error="m", micro=False)
    return ["".join("1" if cell else "0" for cell in row) for row in qr.matrix]


def build_app(access: PhoneAccess) -> Starlette:
    async def guard(request: Request) -> Response | None:
        if not local_client(request.client.host if request.client else None):
            return JSONResponse({"error": "Only phones on the same network can connect"}, 403, headers=API_HEADERS)
        return None

    async def body_json(request: Request) -> dict[str, Any] | None:
        raw = await request.body()
        if len(raw) > MAX_BODY:
            return None
        try:
            import json
            data = json.loads(raw)
        except ValueError:
            return None
        return data if isinstance(data, dict) else None

    def client_key(request: Request) -> str:
        return request.client.host if request.client else "?"

    async def page(request: Request) -> Response:
        if (r := await guard(request)) is not None:
            return r
        path = access.page_path()
        if path is None:
            return Response("Lumi's phone page isn't part of this build.", 503, media_type="text/plain",
                            headers=PAGE_HEADERS)
        return FileResponse(path, media_type="text/html", headers=PAGE_HEADERS)

    async def asset(request: Request) -> Response:
        if (r := await guard(request)) is not None:
            return r
        name = request.path_params["name"]
        if access.dist is None or "/" in name or "\\" in name or Path(name).suffix not in ASSET_TYPES:
            return Response(status_code=404)
        base = (access.dist / "assets").resolve()
        target = (base / name).resolve()
        if target.parent != base or not target.is_file():
            return Response(status_code=404)
        return FileResponse(target, headers={"Cache-Control": "public, max-age=31536000, immutable",
                                             "X-Content-Type-Options": "nosniff"})

    async def favicon(request: Request) -> Response:
        if (r := await guard(request)) is not None:
            return r
        if access.dist and (access.dist / "favicon.svg").is_file():
            return FileResponse(access.dist / "favicon.svg", media_type="image/svg+xml")
        return Response(status_code=404)

    def too_many(request: Request) -> Response | None:
        wait = access.limiter.retry_after(client_key(request))
        if wait:
            return JSONResponse({"error": "Too many tries. Wait a few minutes."}, 429,
                                headers={**API_HEADERS, "Retry-After": str(wait)})
        return None

    async def pair(request: Request) -> Response:
        if (r := await guard(request)) is not None:
            return r
        if (r := too_many(request)) is not None:
            return r
        data = await body_json(request)
        if data is None:
            return JSONResponse({"error": "Bad request"}, 400, headers=API_HEADERS)
        pid = data.get("p")
        key = access.store.pairing_key(pid)
        if key is None:
            access.limiter.failed(client_key(request))
            return JSONResponse({"error": "expired"}, 410, headers=API_HEADERS)
        try:
            hello = unseal(key, data.get("c"), "pair", pid)
        except SealError:
            access.limiter.failed(client_key(request))
            return JSONResponse({"error": "expired"}, 410, headers=API_HEADERS)
        if not access.store.use_pairing(pid):
            return JSONResponse({"error": "expired"}, 410, headers=API_HEADERS)
        dev, dev_key = access.store.add_device((hello or {}).get("name") if isinstance(hello, dict) else "")
        log.info("phone paired: %s", dev.name)
        try:
            access.svc.bus.publish("", "phone_paired", dev.public())
        except Exception:  # noqa: BLE001 (the event is a nicety for the open settings page)
            pass
        reply = seal(key, {"device": dev.id, "key": b64e(dev_key), "name": dev.name}, "pair-reply", pid)
        return JSONResponse({"c": reply}, headers=API_HEADERS)

    async def rpc(request: Request) -> Response:
        if (r := await guard(request)) is not None:
            return r
        if (r := too_many(request)) is not None:
            return r
        data = await body_json(request)
        if data is None:
            return JSONResponse({"error": "Bad request"}, 400, headers=API_HEADERS)
        device_id = data.get("d")
        key = access.store.device_key(device_id)
        if key is None:
            access.limiter.failed(client_key(request))
            return JSONResponse({"error": "unpaired"}, 401, headers=API_HEADERS)
        try:
            req = unseal(key, data.get("c"), "rpc", device_id)
        except SealError:
            access.limiter.failed(client_key(request))
            return JSONResponse({"error": "unpaired"}, 401, headers=API_HEADERS)
        if not isinstance(req, dict):
            return JSONResponse({"error": "Bad request"}, 400, headers=API_HEADERS)
        ts = req.get("ts")
        if not isinstance(ts, (int, float)) or abs(ts / 1000 - access.clock()) > CLOCK_SKEW_S:
            return JSONResponse({"c": seal(key, {"ok": False, "error": "clock", "id": req.get("id")},
                                           "rpc-reply", device_id)}, headers=API_HEADERS)
        access.store.touch(device_id)
        try:
            result = await asyncio.to_thread(access.handle, req.get("op"), req.get("args"))
            body = {"ok": True, "id": req.get("id"), "data": result}
        except LookupError as e:
            body = {"ok": False, "id": req.get("id"), "error": str(e)}
        except Exception:  # noqa: BLE001
            log.exception("phone read failed")
            body = {"ok": False, "id": req.get("id"), "error": "Something went wrong on the computer"}
        return JSONResponse({"c": seal(key, body, "rpc-reply", device_id)}, headers=API_HEADERS)

    routes = [
        Route("/", page, methods=["GET"]),
        Route("/index.html", page, methods=["GET"]),
        Route("/favicon.svg", favicon, methods=["GET"]),
        Route("/assets/{name}", asset, methods=["GET"]),
        Route("/api/pair", pair, methods=["POST"]),
        Route("/api/rpc", rpc, methods=["POST"]),
    ]
    app = Starlette(routes=routes)
    app.add_exception_handler(404, lambda request, exc: Response(status_code=404))
    app.add_exception_handler(405, lambda request, exc: Response(status_code=405))
    return app


def default_dist() -> Path:
    return Path(os.environ.get("MA_FRONTEND_DIST", Path(__file__).resolve().parents[3] / "frontend" / "dist"))

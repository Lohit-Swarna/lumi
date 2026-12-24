"""The local runtime: a bundled llama.cpp ``llama-server`` (https://github.com/ggml-org/llama.cpp, MIT).

``LlamaServer`` supervises one ``llama-server`` process:

* finds the binary (``MA_LLAMA_SERVER_BINARY``, else ``llama-server`` on ``PATH``),
* starts it on demand on a free loopback port with the downloaded GGUF model,
* waits for ``GET /health`` to answer 200 (it answers 503 while the model loads),
* restarts it with exponential backoff when it crashes (giving up after ``max_restarts``
  consecutive crashes; the count resets once it has run for a minute),
* restarts it when the model file changes (a new download or another setup profile),
* passes the vision projector (``--mmproj``) when the model has one (Qwen3-VL), so the chat server
  also describes pictures (the shared screen),
* stops it on shutdown (terminate, then kill).

``LlamaCppRuntime`` holds two of them: the chat model and the embedding model (llama-server serves
embeddings only in ``--embeddings`` mode, so the embedding model runs as a second instance). Nothing
starts until it is first needed (or :meth:`LlamaCppRuntime.warm_up` is called), so the API never
waits for a model at start-up.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import shlex
import shutil
import socket
import sys
import time
from pathlib import Path
from typing import Any, Callable

import httpx

from .base import LLMError

log = logging.getLogger(__name__)

ModelResolver = Callable[[], "Path | None"]
BINARY_NAME = "llama-server.exe" if sys.platform == "win32" else "llama-server"


def find_llama_server(configured: str = "") -> str | None:
    """The llama-server executable: ``configured`` (a path or a command name), else ``llama-server`` on PATH."""
    if configured:
        p = Path(configured).expanduser()
        if p.is_file():
            return str(p)
        return shutil.which(configured)
    return shutil.which("llama-server")


def free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def child_env(lib_dir: str) -> dict[str, str] | None:
    """Environment for llama-server when its shared libraries live in ``lib_dir`` (MA_LLAMA_LIB_DIR)."""
    if not lib_dir:
        return None
    env = dict(os.environ)
    var = {"win32": "PATH", "darwin": "DYLD_FALLBACK_LIBRARY_PATH"}.get(sys.platform, "LD_LIBRARY_PATH")
    env[var] = lib_dir + (os.pathsep + env[var] if env.get(var) else "")
    return env


def _linux_parent_death_signal() -> None:  # pragma: no cover - runs in the child
    """Ask Linux to SIGTERM the server if this backend dies, so no orphan keeps the model in memory."""
    try:
        import ctypes
        import signal
        ctypes.CDLL("libc.so.6").prctl(1, signal.SIGTERM)  # PR_SET_PDEATHSIG
    except Exception:  # noqa: BLE001
        pass


class LlamaServer:
    def __init__(self, role: str, *, binary: str = "", model: ModelResolver, mmproj: ModelResolver | None = None,
                 extra_args: list[str] | None = None,
                 ctx_size: int = 8192, threads: int = 0, gpu_layers: int = -1, embeddings: bool = False,
                 start_timeout_s: float = 180.0, max_restarts: int = 5, log_dir: Path | None = None,
                 host: str = "127.0.0.1", backoff_base_s: float = 1.0, backoff_max_s: float = 30.0,
                 healthy_after_s: float = 60.0, lib_dir: str = ""):
        self.role = role
        self.binary_setting = binary
        self.model = model
        self.mmproj = mmproj or (lambda: None)
        self.extra_args = list(extra_args or [])
        self.ctx_size = ctx_size
        self.threads = threads
        self.gpu_layers = gpu_layers
        self.embeddings = embeddings
        self.start_timeout_s = start_timeout_s
        self.max_restarts = max_restarts
        self.log_dir = log_dir
        self.host = host
        self.backoff_base_s = backoff_base_s
        self.backoff_max_s = backoff_max_s
        self.healthy_after_s = healthy_after_s
        self.lib_dir = lib_dir

        self.state = "stopped"  # stopped | starting | ready | restarting | failed | missing_model | missing_binary
        self.error = ""
        self.port: int | None = None
        self.model_path: Path | None = None
        self.mmproj_path: Path | None = None  # the projector the running server was started with
        self.restarts = 0  # total restarts after crashes
        self._crashes = 0  # consecutive crashes
        self._proc: asyncio.subprocess.Process | None = None
        self._watch: asyncio.Task | None = None
        self._lock = asyncio.Lock()
        self._stopping = False
        self._started_at = 0.0
        self._last_attempt = -1e9
        self._http = httpx.AsyncClient(timeout=5.0, trust_env=False)  # loopback only: never via a proxy

    # ------------------------------------------------------------------ public
    @property
    def url(self) -> str:
        return f"http://{self.host}:{self.port}"

    @property
    def running(self) -> bool:
        return self._proc is not None and self._proc.returncode is None

    def binary(self) -> str | None:
        return find_llama_server(self.binary_setting)

    def _projector(self) -> Path | None:
        """The vision projector file to load with the model, if there is one on disk."""
        if self.embeddings:
            return None
        p = self.mmproj()
        return p if p is not None and p.is_file() else None

    def command(self, binary: str, model: Path, port: int, mmproj: Path | None = None) -> list[str]:
        cmd = [binary, "-m", str(model), "--host", self.host, "--port", str(port), "-c", str(self.ctx_size)]
        if mmproj is not None and not self.embeddings:
            cmd += ["--mmproj", str(mmproj)]
        if self.embeddings:
            # non-causal embedding models need the whole input in one batch
            n = str(self.ctx_size)
            cmd += ["--embeddings", "--pooling", "mean", "-b", n, "-ub", n, "-np", "1"]
        else:
            cmd += ["--jinja", "-np", "1"]
        if self.threads > 0:
            cmd += ["-t", str(self.threads)]
        if self.gpu_layers >= 0:
            cmd += ["-ngl", str(self.gpu_layers)]
        return cmd + self.extra_args

    async def ensure(self) -> str:
        """Start the server if needed (or restart it for a new model file) and return its base URL."""
        if self.state == "ready" and self.running and self.model_path == self.model() \
                and self.mmproj_path == self._projector():
            return self.url
        async with self._lock:
            model = self.model()
            if self.state == "ready" and self.running and self.model_path == model \
                    and self.mmproj_path == self._projector():
                return self.url
            if self.state == "failed" and model == self.model_path and time.monotonic() - self._last_attempt < 30:
                raise LLMError(f"The local {self._what()} stopped working: {self.error}")
            if self.running:
                await self._terminate()
            await self._start(model)
            return self.url

    async def stop(self) -> None:
        async with self._lock:
            await self._terminate()
            self.state = "stopped"
        await self._http.aclose()

    def health(self) -> dict[str, Any]:
        model = self.model_path or self.model()
        out: dict[str, Any] = {"state": self.state, "model": model.name if model else "", "port": self.port,
                               "vision": self.vision_ready(),
                               "restarts": self.restarts, "pid": self._proc.pid if self.running and self._proc else None}
        if self.error:
            out["error"] = self.error
        return out

    def vision_ready(self) -> bool:
        """True when the server runs (or will start) with a vision projector."""
        if self.running and self.state == "ready":
            return self.mmproj_path is not None
        return self._projector() is not None

    # ------------------------------------------------------------------ internals
    def _what(self) -> str:
        return "embedding model" if self.embeddings else "language model"

    async def _start(self, model: Path | None) -> None:
        self._last_attempt = time.monotonic()
        binary = self.binary()
        if not binary:
            self.state, self.error = "missing_binary", "the local AI runtime (llama-server) is not installed"
            raise LLMError("The local AI runtime is missing (set MA_LLAMA_SERVER_BINARY or put llama-server on PATH)")
        if model is None or not model.is_file():
            self.state, self.error = "missing_model", f"the {self._what()} is not downloaded yet"
            raise LLMError(f"The {self._what()} is not downloaded yet. Finish setup in the Lumi app.")
        self.model_path = model
        self._stopping = False
        await self._spawn(binary, model)

    async def _spawn(self, binary: str, model: Path) -> None:
        self.state, self.error = "starting", ""
        self.port = free_port(self.host)
        self.mmproj_path = self._projector()
        cmd = self.command(binary, model, self.port, self.mmproj_path)
        kwargs: dict[str, Any] = {}
        if sys.platform == "win32":  # pragma: no cover
            kwargs["creationflags"] = getattr(__import__("subprocess"), "CREATE_NO_WINDOW", 0)
        elif sys.platform.startswith("linux"):
            kwargs["preexec_fn"] = _linux_parent_death_signal
        env = child_env(self.lib_dir)
        if env is not None:
            kwargs["env"] = env
            # ggml loads its CPU/GPU backends (libggml-cpu-*.so, ggml-*.dll, ...) from the executable's
            # folder or the working directory: run it from the library folder
            kwargs["cwd"] = self.lib_dir
        logf = self._open_log()
        log.info("starting llama-server (%s) on port %s with %s", self.role, self.port, model.name)
        try:
            self._proc = await asyncio.create_subprocess_exec(*cmd, stdin=asyncio.subprocess.DEVNULL, stdout=logf,
                                                              stderr=logf, **kwargs)
        except OSError as e:
            self.state, self.error = "failed", f"cannot start llama-server: {e}"
            raise LLMError(f"Cannot start the local AI runtime: {e}") from e
        finally:
            if not isinstance(logf, int):
                logf.close()
        self._started_at = time.monotonic()
        try:
            await self._wait_healthy()
        except LLMError:
            await self._kill(self._proc)
            self._proc = None
            raise
        self.state = "ready"
        if self._watch is None or self._watch.done():
            self._watch = asyncio.create_task(self._supervise(), name=f"llama-server-{self.role}")

    def _open_log(self):  # noqa: ANN202
        if self.log_dir is None:
            return asyncio.subprocess.DEVNULL
        try:
            self.log_dir.mkdir(parents=True, exist_ok=True)
            return open(self.log_dir / f"llama-server-{self.role}.log", "wb")  # noqa: SIM115
        except OSError:
            return asyncio.subprocess.DEVNULL

    def _log_tail(self, n: int = 400) -> str:
        if self.log_dir is None:
            return ""
        try:
            data = (self.log_dir / f"llama-server-{self.role}.log").read_bytes()[-4000:]
        except OSError:
            return ""
        lines = [ln for ln in data.decode(errors="replace").splitlines() if " E " in ln or "error" in ln.lower()]
        return (lines[-1] if lines else "")[-n:]

    async def _wait_healthy(self) -> None:
        deadline = time.monotonic() + self.start_timeout_s
        while time.monotonic() < deadline:
            if self._proc is None or self._proc.returncode is not None:
                code = self._proc.returncode if self._proc else None
                tail = self._log_tail()
                self.state, self.error = "failed", f"llama-server exited with code {code}" + (f": {tail}" if tail else "")
                raise LLMError(f"The local {self._what()} could not start ({self.error})")
            try:
                r = await self._http.get(self.url + "/health")
                if r.status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.25)
        self.state, self.error = "failed", f"llama-server did not become ready within {self.start_timeout_s:.0f} s"
        raise LLMError(f"The local {self._what()} took too long to start")

    async def _supervise(self) -> None:
        """Restart the server when it dies unexpectedly, with exponential backoff."""
        while True:
            proc = self._proc
            if proc is None:
                return
            code = await proc.wait()
            if self._stopping or proc is not self._proc:
                return
            self._proc = None
            ran = time.monotonic() - self._started_at
            if ran >= self.healthy_after_s:
                self._crashes = 0
            self._crashes += 1
            tail = self._log_tail()
            log.warning("llama-server (%s) exited with code %s after %.0f s%s", self.role, code, ran,
                        f": {tail}" if tail else "")
            while True:
                if self._crashes > self.max_restarts:
                    self.state, self.error = "failed", f"llama-server stopped {self._crashes} times in a row (last code {code})"
                    return
                delay = min(self.backoff_max_s, self.backoff_base_s * 2 ** (self._crashes - 1))
                self.state, self.error = "restarting", f"llama-server exited with code {code}; restarting in {delay:.0f} s"
                await asyncio.sleep(delay)
                async with self._lock:
                    if self._stopping:
                        return
                    if self.running:  # ensure() already started it again
                        break
                    binary, model = self.binary(), self.model()
                    if not binary or model is None or not model.is_file():
                        self.state, self.error = "failed", "the runtime or the model file disappeared"
                        return
                    self.model_path = model
                    self.restarts += 1
                    try:
                        await self._spawn(binary, model)
                        break
                    except LLMError as e:
                        log.warning("llama-server (%s) restart failed: %s", self.role, e)
                        self._crashes += 1

    @staticmethod
    async def _kill(proc: asyncio.subprocess.Process | None) -> None:
        if proc is None or proc.returncode is not None:
            return
        with contextlib.suppress(ProcessLookupError):
            proc.terminate()
        try:
            await asyncio.wait_for(proc.wait(), timeout=10)
        except asyncio.TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
            with contextlib.suppress(Exception):
                await asyncio.wait_for(proc.wait(), timeout=5)

    async def _terminate(self) -> None:
        self._stopping = True
        proc, self._proc = self._proc, None
        watch, self._watch = self._watch, None
        if watch is not None and not watch.done() and watch is not asyncio.current_task():
            watch.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await watch
        await self._kill(proc)


class LlamaCppRuntime:
    """The chat server and the embedding server of the desktop app."""

    def __init__(self, settings, chat_model: ModelResolver, embedding_model: ModelResolver,  # noqa: ANN001
                 chat_mmproj: ModelResolver | None = None):
        extra = shlex.split(settings.llama_extra_args, posix=os.name != "nt") if settings.llama_extra_args else []
        common = dict(binary=settings.llama_server_binary, threads=settings.llama_threads,
                      gpu_layers=settings.llama_gpu_layers, start_timeout_s=settings.llama_start_timeout_s,
                      max_restarts=settings.llama_max_restarts, log_dir=settings.data_dir / "logs",
                      lib_dir=settings.llama_lib_dir)
        self.chat = LlamaServer("chat", model=chat_model, mmproj=chat_mmproj, ctx_size=settings.llama_ctx_size,
                                extra_args=extra, **common)
        self.embed = LlamaServer("embedding", model=embedding_model, ctx_size=2048, embeddings=True, **common)

    async def chat_url(self) -> str:
        return await self.chat.ensure()

    async def embed_url(self) -> str:
        return await self.embed.ensure()

    def binary(self) -> str | None:
        return self.chat.binary()

    def vision(self) -> bool:
        return self.chat.vision_ready()

    async def warm_up(self) -> None:
        """Start both servers in the background when their models are present (never raises)."""
        for server in (self.chat, self.embed):
            model = server.model()
            if model is not None and model.is_file() and server.binary():
                try:
                    await server.ensure()
                except LLMError as e:
                    log.warning("could not start the %s server: %s", server.role, e)

    def health(self) -> dict[str, Any]:
        return {"backend": "llamacpp", "binary": bool(self.binary()), "chat": self.chat.health(),
                "embedding": self.embed.health()}

    async def llm_health(self) -> dict[str, Any]:
        h = self.chat.health()
        ok = h["state"] == "ready" or (h["state"] == "stopped" and self.binary() is not None
                                       and (m := self.chat.model()) is not None and m.is_file())
        out = {"ok": ok, "model": h["model"], "runtime": h["state"]}
        if not self.binary():
            out["error"] = "the local AI runtime (llama-server) is not installed"
        elif not h["model"] or not ((m := self.chat.model()) and m.is_file()):
            out["error"] = "the language model is not downloaded yet (finish setup)"
        elif h.get("error"):
            out["error"] = h["error"]
        return out

    async def aclose(self) -> None:
        await asyncio.gather(self.chat.stop(), self.embed.stop(), return_exceptions=True)

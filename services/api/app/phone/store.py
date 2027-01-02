"""Phone reading state: on/off, port, paired phones (``<data_dir>/phone.json``, mode 0600) and the
one-time pairing codes (memory only, single use, a few minutes)."""
from __future__ import annotations

import json
import os
import secrets
import threading
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .crypto import b64d, b64e, new_key

FILE = "phone.json"
DEFAULT_PORT = 8766
MAX_DEVICES = 10
MAX_PENDING = 3
NAME_MAX = 60
TOUCH_EVERY_S = 60.0


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class Device:
    id: str
    name: str
    key: str  # base64url; this computer needs it to seal answers, so it is kept (file is 0600)
    paired_at: str
    last_seen: str = ""

    def public(self) -> dict[str, Any]:
        return {"id": self.id, "name": self.name, "paired_at": self.paired_at, "last_seen": self.last_seen or None}


@dataclass
class State:
    enabled: bool = False
    port: int = DEFAULT_PORT
    devices: list[Device] = field(default_factory=list)


def clean_name(name: Any) -> str:
    text = " ".join(str(name or "").split())
    text = "".join(ch for ch in text if ch.isprintable())
    return (text[:NAME_MAX] or "Phone").strip()


class PhoneStore:
    def __init__(self, data_dir: Path, clock=time.time, default_port: int = DEFAULT_PORT):  # noqa: ANN001
        self.path = Path(data_dir) / FILE
        self.clock = clock
        self.default_port = default_port
        self._lock = threading.RLock()
        self._pending: dict[str, tuple[bytes, float]] = {}
        self._touched: dict[str, float] = {}
        self.state = self._load()

    # ------------------------------------------------------------------ file
    def _load(self) -> State:
        try:
            raw = json.loads(self.path.read_text())
        except FileNotFoundError:
            return State(port=self.default_port)
        except (OSError, ValueError):
            return State(port=self.default_port)
        devices = []
        for d in raw.get("devices") or []:
            try:
                if len(b64d(d["key"])) == 32:
                    devices.append(Device(id=str(d["id"]), name=clean_name(d.get("name")), key=d["key"],
                                          paired_at=str(d.get("paired_at") or ""), last_seen=str(d.get("last_seen") or "")))
            except (KeyError, TypeError, ValueError):
                continue
        port = raw.get("port")
        return State(enabled=bool(raw.get("enabled")),
                     port=port if isinstance(port, int) and 1024 <= port <= 65535 else self.default_port,
                     devices=devices[:MAX_DEVICES])

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        data = {"enabled": self.state.enabled, "port": self.state.port,
                "devices": [asdict(d) for d in self.state.devices]}
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(data, f, indent=1)
        os.replace(tmp, self.path)
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass

    # ------------------------------------------------------------------ settings
    @property
    def enabled(self) -> bool:
        return self.state.enabled

    @property
    def port(self) -> int:
        return self.state.port

    def set_enabled(self, on: bool) -> None:
        with self._lock:
            self.state.enabled = bool(on)
            if not on:
                self._pending.clear()
            self._save()

    def set_port(self, port: int) -> None:
        with self._lock:
            self.state.port = int(port)
            self._save()

    # ------------------------------------------------------------------ devices
    def devices(self) -> list[Device]:
        with self._lock:
            return list(self.state.devices)

    def device_key(self, device_id: Any) -> bytes | None:
        if not isinstance(device_id, str):
            return None
        with self._lock:
            for d in self.state.devices:
                if secrets.compare_digest(d.id, device_id):
                    return b64d(d.key)
        return None

    def add_device(self, name: Any) -> tuple[Device, bytes]:
        key = new_key()
        dev = Device(id="ph_" + secrets.token_hex(8), name=clean_name(name), key=b64e(key), paired_at=_now_iso())
        with self._lock:
            self.state.devices.append(dev)
            # keep the newest phones when someone pairs many times
            self.state.devices = self.state.devices[-MAX_DEVICES:]
            self._save()
        return dev, key

    def remove_device(self, device_id: str) -> bool:
        with self._lock:
            before = len(self.state.devices)
            self.state.devices = [d for d in self.state.devices if d.id != device_id]
            if len(self.state.devices) == before:
                return False
            self._save()
            return True

    def remove_all(self) -> int:
        with self._lock:
            n = len(self.state.devices)
            self.state.devices = []
            self._pending.clear()
            self._save()
            return n

    def touch(self, device_id: str) -> None:
        """Record when a phone last read something (written at most once a minute per phone)."""
        now = self.clock()
        with self._lock:
            if now - self._touched.get(device_id, 0.0) < TOUCH_EVERY_S:
                return
            self._touched[device_id] = now
            for d in self.state.devices:
                if d.id == device_id:
                    d.last_seen = _now_iso()
                    self._save()
                    return

    # ------------------------------------------------------------------ pairing codes
    def new_pairing(self, ttl_s: float) -> tuple[str, bytes, float]:
        """A one-time pairing id and key. Only the newest few stay valid."""
        pid = secrets.token_urlsafe(9)
        key = new_key()
        expires = self.clock() + ttl_s
        with self._lock:
            self._prune()
            self._pending[pid] = (key, expires)
            while len(self._pending) > MAX_PENDING:
                self._pending.pop(next(iter(self._pending)))
        return pid, key, expires

    def pairing_key(self, pid: Any) -> bytes | None:
        """The key of a pairing that is still valid, without using it up."""
        if not isinstance(pid, str):
            return None
        with self._lock:
            self._prune()
            item = self._pending.get(pid)
            return item[0] if item else None

    def use_pairing(self, pid: str) -> bool:
        """Use a pairing up. False when it was already used or has expired."""
        with self._lock:
            self._prune()
            return self._pending.pop(pid, None) is not None

    def _prune(self) -> None:
        now = self.clock()
        for pid in [p for p, (_, exp) in self._pending.items() if exp <= now]:
            self._pending.pop(pid, None)

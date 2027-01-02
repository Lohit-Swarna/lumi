"""Where sharing connections are kept: ``share-connections.json`` in Lumi's data folder, readable by
the user only (mode 0600), like the team server's access code. Keys and webhook addresses never leave
the engine: the API reports which fields are set, not their values.

On a team server this file is on the server, so its connections are shared by everyone who uses that
server (a team's Slack channel, for example). That is said in Settings > Sharing.
"""
from __future__ import annotations

import json
import logging
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)
FILE_NAME = "share-connections.json"


class ConnectionStore:
    def __init__(self, data_dir: Path | str):
        self.path = Path(data_dir) / FILE_NAME
        self._lock = threading.Lock()

    def _read(self) -> dict[str, dict[str, Any]]:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            log.warning("the sharing connections file could not be read; starting without connections")
            return {}
        return {k: v for k, v in raw.items() if isinstance(v, dict)} if isinstance(raw, dict) else {}

    def _write(self, data: dict[str, dict[str, Any]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1)
        try:
            os.chmod(tmp, 0o600)
        except OSError:  # Windows: the file is in the user's own profile
            pass
        os.replace(tmp, self.path)

    def all(self) -> dict[str, dict[str, Any]]:
        with self._lock:
            return self._read()

    def get(self, provider: str) -> dict[str, Any] | None:
        return self.all().get(provider)

    def put(self, provider: str, values: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            data = self._read()
            data[provider] = {**values, "connected_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")}
            self._write(data)
            return data[provider]

    def remove(self, provider: str) -> bool:
        with self._lock:
            data = self._read()
            if provider not in data:
                return False
            del data[provider]
            self._write(data)
            return True

    def clear(self) -> None:
        with self._lock:
            try:
                self.path.unlink()
            except FileNotFoundError:
                pass

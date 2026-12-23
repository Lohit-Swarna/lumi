"""Authentication helpers: API token, signed session tokens and login rate limiting.

Session tokens are ``mm1.<payload>.<signature>``: the payload (base64url JSON with expiry) is signed
with HMAC-SHA256. The key is derived from ``MA_SECRET_KEY`` (or a random key generated once and kept
in ``<data_dir>/secret.key``) and from the admin password, so changing the password signs everyone out.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from collections import defaultdict, deque
from pathlib import Path

PREFIX = "mm1"


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def load_or_create_secret(data_dir: Path) -> str:
    path = Path(data_dir) / "secret.key"
    try:
        return path.read_text().strip()
    except FileNotFoundError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    value = secrets.token_hex(32)
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(value)
    except FileExistsError:  # another worker won the race
        return path.read_text().strip()
    return value


class LoginLimiter:
    """At most ``max_attempts`` failed logins per client within ``window_s`` seconds."""

    def __init__(self, max_attempts: int = 5, window_s: float = 300.0, clock=time.monotonic):  # noqa: ANN001
        self.max_attempts = max_attempts
        self.window_s = window_s
        self.clock = clock
        self._fails: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str) -> deque[float]:
        q = self._fails[key]
        now = self.clock()
        while q and now - q[0] > self.window_s:
            q.popleft()
        return q

    def retry_after(self, key: str) -> int:
        """0 when the client may try; otherwise seconds to wait."""
        with self._lock:
            q = self._prune(key)
            if len(q) < self.max_attempts:
                return 0
            return max(1, int(self.window_s - (self.clock() - q[0])))

    def failed(self, key: str) -> None:
        with self._lock:
            self._prune(key).append(self.clock())
            if len(self._fails) > 10000:  # bound memory under a spray of addresses
                for k in list(self._fails)[:5000]:
                    self._fails.pop(k, None)

    def reset(self, key: str) -> None:
        with self._lock:
            self._fails.pop(key, None)


class AuthManager:
    def __init__(self, settings, clock=time.time):  # noqa: ANN001
        self.settings = settings
        self.clock = clock
        secret = settings.secret_key or load_or_create_secret(settings.data_dir)
        pw_tag = hashlib.sha256(settings.admin_password.encode()).hexdigest()
        self._key = hmac.new(secret.encode(), f"session|{pw_tag}".encode(), hashlib.sha256).digest()
        self.limiter = LoginLimiter(settings.login_max_attempts, settings.login_window_s)

    @property
    def password_login(self) -> bool:
        return bool(self.settings.admin_password)

    @property
    def auth_required(self) -> bool:
        return bool(self.settings.api_token or self.settings.admin_password)

    def check_password(self, password: str) -> bool:
        expected = self.settings.admin_password
        if not expected:
            return False
        return hmac.compare_digest(hashlib.sha256(password.encode()).digest(), hashlib.sha256(expected.encode()).digest())

    def issue(self) -> tuple[str, int]:
        now = int(self.clock())
        exp = now + int(self.settings.session_ttl_s)
        payload = _b64(json.dumps({"iat": now, "exp": exp, "n": secrets.token_hex(8)}, separators=(",", ":")).encode())
        sig = _b64(hmac.new(self._key, f"{PREFIX}.{payload}".encode(), hashlib.sha256).digest())
        return f"{PREFIX}.{payload}.{sig}", exp

    def verify_session(self, token: str) -> bool:
        try:
            prefix, payload, sig = token.split(".")
        except ValueError:
            return False
        if prefix != PREFIX:
            return False
        expected = _b64(hmac.new(self._key, f"{PREFIX}.{payload}".encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(expected.encode(), sig.encode()):
            return False
        try:
            data = json.loads(_unb64(payload))
            return int(data["exp"]) > self.clock()
        except (ValueError, KeyError, TypeError):
            return False

    def check(self, given: str | None) -> bool:
        """True if no auth is configured, or ``given`` is the API token or a valid session token."""
        if not self.auth_required:
            return True
        if not given or len(given) > 4096:
            return False
        api = self.settings.api_token
        if api and hmac.compare_digest(api.encode(), given.encode()):
            return True
        return self.password_login and self.verify_session(given)

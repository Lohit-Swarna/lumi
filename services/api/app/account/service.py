"""Account state: the identity (persisted in the settings table under ``account``, no tokens) and the
calendar access token (memory only)."""
from __future__ import annotations

import copy
import logging
import threading
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

log = logging.getLogger(__name__)

SETTINGS_KEY = "account"
PROVIDERS = ("google", "github", "microsoft", "claude")
CALENDAR_PROVIDERS = ("google", "microsoft")
IDENTITY_FIELDS = ("provider", "sub", "email", "name", "picture")
# a calendar token this close to expiry is treated as gone (the desktop app pushes a new one well before)
TOKEN_MARGIN = timedelta(seconds=30)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") if dt else None


class AccountService:
    """Who is signed in to the desktop app, and the calendar token it pushed."""

    def __init__(self, db, bus=None, clock: Callable[[], datetime] = _utcnow):  # noqa: ANN001
        self.db = db
        self.bus = bus
        self.clock = clock
        self._lock = threading.Lock()
        self._account: dict[str, Any] | None = self._load()
        self._calendar: dict[str, Any] | None = None  # {provider, access_token, expires_at: datetime}
        self._sync: dict[str, Any] = {"last_sync": None, "error": None}
        self._listeners: list[Callable[[], Any]] = []

    # ------------------------------------------------------------------ persistence
    def _load(self) -> dict[str, Any] | None:
        try:
            raw = self.db.get_settings().get(SETTINGS_KEY)
        except Exception:  # noqa: BLE001 - a broken row must not stop the engine
            return None
        if isinstance(raw, dict) and raw.get("provider") in PROVIDERS and raw.get("sub"):
            return {k: str(raw.get(k) or "") for k in IDENTITY_FIELDS}
        return None

    def _save(self) -> None:
        self.db.put_settings({SETTINGS_KEY: dict(self._account) if self._account else {}})

    # ------------------------------------------------------------------ reads (used across the engine)
    def current(self) -> dict[str, Any] | None:
        """The signed-in account ``{provider, sub, email, name, picture}``, or None."""
        with self._lock:
            return copy.deepcopy(self._account)

    def owner(self) -> tuple[str, str] | None:
        """``(name, email)`` of the signed-in owner, or None."""
        a = self.current()
        if not a:
            return None
        name = a["name"] or (a["email"].split("@", 1)[0] if a["email"] else "")
        return name, a["email"].lower()

    @property
    def owner_name(self) -> str:
        o = self.owner()
        return o[0] if o else ""

    @property
    def owner_email(self) -> str:
        o = self.owner()
        return o[1] if o else ""

    # ------------------------------------------------------------------ calendar token
    def calendar_token(self, now: datetime | None = None) -> tuple[str, str] | None:
        """``(provider, access_token)`` while the pushed token is valid, else None."""
        now = now or self.clock()
        with self._lock:
            c = self._calendar
            if not c or not self._account:
                return None
            if c["expires_at"] - TOKEN_MARGIN <= now:
                return None
            return c["provider"], c["access_token"]

    def calendar_provider(self) -> str | None:
        with self._lock:
            return self._calendar["provider"] if self._calendar else None

    def record_sync(self, ok: bool, error: str | None = None) -> None:
        with self._lock:
            if ok:
                self._sync = {"last_sync": _iso(self.clock()), "error": None}
            else:
                self._sync = {**self._sync, "error": error or "Your calendar couldn't be read right now."}

    def calendar_status(self, now: datetime | None = None) -> dict[str, Any]:
        now = now or self.clock()
        token = self.calendar_token(now)
        with self._lock:
            provider = self._calendar["provider"] if self._calendar else None
            error = self._sync["error"]
            if self._calendar and token is None and not error:
                error = "Lumi needs a fresh permission to see your calendar. Open Lumi on this computer."
            return {"connected": token is not None and not self._sync["error"], "provider": provider,
                    "last_sync": self._sync["last_sync"], "error": error}

    def on_calendar_change(self, fn: Callable[[], Any]) -> None:
        """Called after the calendar token appears, changes provider or goes away (the calendar watcher
        refreshes then)."""
        self._listeners.append(fn)

    def _notify(self) -> None:
        for fn in list(self._listeners):
            try:
                fn()
            except Exception:  # noqa: BLE001
                log.exception("calendar change listener failed")

    # ------------------------------------------------------------------ writes
    def set(self, account: dict[str, Any], calendar: dict[str, Any] | None) -> dict[str, Any]:
        """Store the identity (``PUT /api/account``). ``calendar``: ``{provider, access_token, expires_at}``
        with ``expires_at`` a datetime, or None."""
        ident = {k: str(account.get(k) or "") for k in IDENTITY_FIELDS}
        with self._lock:
            old = self._account
            same_person = bool(old) and old["provider"] == ident["provider"] and old["sub"] == ident["sub"]
            before = (self._calendar or {}).get("provider"), (self._calendar or {}).get("access_token")
            self._account = ident
            if not same_person:
                self._sync = {"last_sync": None, "error": None}
            if calendar:
                exp = calendar["expires_at"]
                if exp.tzinfo is None:
                    exp = exp.replace(tzinfo=timezone.utc)
                self._calendar = {"provider": calendar["provider"], "access_token": calendar["access_token"],
                                  "expires_at": exp.astimezone(timezone.utc)}
            else:
                self._calendar = None
            after = (self._calendar or {}).get("provider"), (self._calendar or {}).get("access_token")
            changed_identity = old != ident
            if changed_identity:
                self._save()
            token_appeared = before[0] != after[0] or (before[1] is None) != (after[1] is None)
            # a new token after a failed sync: try again now
            retry = after[1] is not None and after[1] != before[1] and bool(self._sync["error"])
            if token_appeared or retry:
                self._sync = {**self._sync, "error": None}
        if changed_identity:
            log.info("signed in with %s", ident["provider"])
            self._publish()
        if token_appeared or retry or not same_person:
            self._notify()
        return dict(ident)

    def clear(self) -> None:
        """Sign-out: forget the identity and the calendar token."""
        with self._lock:
            had = self._account is not None or self._calendar is not None
            self._account = None
            self._calendar = None
            self._sync = {"last_sync": None, "error": None}
            self._save()
        if had:
            log.info("signed out")
            self._publish()
            self._notify()

    def _publish(self) -> None:
        if self.bus is not None:
            self.bus.publish("", "account", {"account": self.current()})


def reset_runtime_settings(store) -> None:  # noqa: ANN001
    """Every runtime settings section back to its default (env-derived) value, listeners notified."""
    reset = getattr(store, "reset", None)
    if callable(reset):
        reset()
        return
    from ..runtime_settings import SECTIONS, RuntimeSettings, defaults_from_env
    defaults = RuntimeSettings.model_validate(defaults_from_env(store.env))
    with store._lock:  # noqa: SLF001 - RuntimeSettingsStore has no public reset
        old = store._current  # noqa: SLF001
        store.db.put_settings({k: getattr(defaults, k).model_dump(mode="json") for k in SECTIONS})
        store._current = defaults  # noqa: SLF001
    for fn in list(store._listeners):  # noqa: SLF001
        fn(old, defaults)

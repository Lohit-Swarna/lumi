"""Logging: plain text (default) or JSON lines (``MA_LOG_FORMAT=json``), with secret redaction.

Tokens in URLs (``?token=...``), bearer headers and the configured secrets are masked in every log
record, including uvicorn's access log.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone

_PATTERNS = [
    re.compile(r"(?i)([?&](?:token|access_token|password)=)[^&\s\"']+"),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]+"),
]
_STD = set(vars(logging.LogRecord("", 0, "", 0, "", None, None))) | {"message", "asctime", "color_message"}


class RedactFilter(logging.Filter):
    def __init__(self, secrets: list[str] | None = None):
        super().__init__()
        self.secrets = [s for s in (secrets or []) if s and len(s) >= 4]

    def redact(self, text: str) -> str:
        for p in _PATTERNS:
            text = p.sub(r"\1[redacted]", text)
        for s in self.secrets:
            text = text.replace(s, "[redacted]")
        return text

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
        except Exception:  # noqa: BLE001
            return True
        clean = self.redact(msg)
        if clean != msg:
            record.msg, record.args = clean, None
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        out = {"ts": datetime.fromtimestamp(record.created, timezone.utc).isoformat(), "level": record.levelname,
               "logger": record.name, "message": record.getMessage()}
        for k, v in record.__dict__.items():
            if k not in _STD and not k.startswith("_"):
                try:
                    json.dumps(v)
                    out[k] = v
                except TypeError:
                    out[k] = repr(v)
        if record.exc_info:
            out["exc"] = self.formatException(record.exc_info)
        return json.dumps(out, ensure_ascii=False)


TEXT_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"


def configure_logging(level: str = "INFO", fmt: str = "text", secrets: list[str] | None = None) -> RedactFilter:
    redact = RedactFilter(secrets)
    formatter: logging.Formatter = JsonFormatter() if fmt == "json" else logging.Formatter(TEXT_FORMAT)
    root = logging.getLogger()
    if not root.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(formatter)
        root.addHandler(handler)
    root.setLevel(level.upper() if isinstance(level, str) else level)
    for name in ("", "uvicorn", "uvicorn.error", "uvicorn.access"):
        lg = logging.getLogger(name)
        lg.filters = [f for f in lg.filters if not isinstance(f, RedactFilter)]
        lg.addFilter(redact)
        for h in lg.handlers:
            h.filters = [f for f in h.filters if not isinstance(f, RedactFilter)]
            h.addFilter(redact)  # also catches records propagated from child loggers
            if fmt == "json":
                h.setFormatter(formatter)
    return redact

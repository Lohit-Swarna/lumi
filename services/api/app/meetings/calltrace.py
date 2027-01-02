"""Call reports: what the meeting bot saw and did while joining and in the call, without personal content.

A real Meet, Teams or Zoom call is the only place the selectors in ``selectors/*.json`` meet the live site, and
when a join fails there the question is always the same: which screen was Lumi on, which buttons did it find,
and which did it look for and never see? Every ``BrowserMeetingBot`` keeps a :class:`CallTrace` that answers
this. It holds

* a timeline of join steps (page opened, join screen found, name entered, join clicked, waiting, admitted ...),
* for every element key of the selector file, which selector matched first (its index), or that it was looked
  for and never found,
* which text cues of the selector file showed on the page (the platform's own UI sentences),
* counts from the call (chat messages seen and sent, how many different speakers, the most participants, audio
  chunks) and the time of the first of each,
* the browser (Chrome/Edge/bundled, version, with or without a window) and the operating system,
* when something failed: an outline of the controls on the page (buttons, boxes, dialogs) in which every label
  is cut down to a fixed vocabulary of UI words, so names, chat text, meeting titles and codes never appear.

It never holds audio, transcript or chat text, participant names, e-mail addresses, the meeting link (only its
host and the shape of its path) or screenshots. Traces live in memory (the last ``MAX_TRACES``) and are written to
disk only when the person asks for a call report (``save_reports``); one short summary goes to the log when a
bot closes.
"""
from __future__ import annotations

import json
import logging
import platform as _platform
import re
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

log = logging.getLogger(__name__)

MAX_TRACES = 20
MAX_EVENTS = 400
MAX_OUTLINE = 120
REPORT_VERSION = 1

# Words that may appear in an outline label. Anything else (a name, a meeting title, a code) becomes "…".
VOCAB = set("""
a about accept access account activate add admit admitted agree all allow allowed and anyone anyway app apps
are as ask asking at attendee attendees audio authorized available away back background be before blur both
breakout browser but button by call calls camera cameras can cancel caption captions change chat check close
closed code computer conference confirm connect connected connecting connection continue control controls cookie
cookies could deny denied desktop details device devices dial dialog disable disabled disconnect disconnected
dismiss display do don't download edit effects email emoji enable enabled end ended enter error everyone exit
expand failed feedback file for from full gallery get go got guest hand hang hangup has have help here hide
host how i i'm id in info information instead internet invalid invite is it join joined joining just keep
language later launch layout learn leave left let light link list live lobby manage meet meeting meetings
message messages mic microphone minimize more mute muted my name necessary need network new next no not notes
now of off ok okay on one only open options or organizer other others out panel participant participants
passcode password pause people permission phone pin please present presentation presenting preview privacy
private raise react reaction reactions ready recording reconnect reconnecting record reject remove removed
request required retry return robot room save screen search security see select send sent settings share
sharing show sign signed signin skip sound speaker speakers speaking spotlight start started stop submit switch
system tab talk terms test the this through tile to toggle tools transcript transcription try turn type
unavailable unmute unmuted unpin up use using verify video view wait waiting was we web webinar welcome when
while whiteboard window with without you you're your
""".split())
# path segments of meeting links that say which kind of page it is (everything else becomes "*")
PATH_WORDS = {"j", "w", "s", "wc", "join", "my", "l", "meetup-join", "v2", "light-meetings", "launch", "meet",
              "webinar", "start", "_", "dl", "lookup"}
_WORD = re.compile(r"[A-Za-z']+|\d+|[^\sA-Za-z\d]")
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
_SAFE_ID = re.compile(r"^[a-z][a-z0-9]*(?:[-_]{1,2}[a-z0-9]+)*$")


def scrub_label(text: str, max_words: int = 12) -> str:
    """A control's label with only vocabulary words kept: "Mute Sam Lee" -> "mute …", "Ask to join" -> "ask to join"."""
    if not text:
        return ""
    text = _EMAIL.sub(" ", " ".join(str(text).split()))
    out: list[str] = []
    for tok in _WORD.findall(text):
        low = tok.lower()
        if low in VOCAB:
            out.append(low)
        elif tok.isdigit():
            word = "#"
            if not out or out[-1] != word:
                out.append(word)
        elif len(tok) == 1 and not tok.isalnum():
            if tok in "()[]:+/-?!." and out and out[-1] != tok:
                out.append(tok)
        elif not out or out[-1] != "…":
            out.append("…")
        if len(out) >= max_words:
            out.append("…")
            break
    if not any(w in VOCAB for w in out):
        return ""  # nothing but names, codes and numbers
    s = " ".join(out)
    s = re.sub(r"\s+([)\]:?!.])", r"\1", s).replace("( ", "(").strip(" -/+:")
    return s


def scrub_id(value: str) -> str:
    """A test id, element id or class list kept only when it is a lowercase code like ``prejoin-join-button``."""
    keep = []
    for part in str(value or "").split():
        if len(part) <= 60 and _SAFE_ID.match(part) and not re.search(r"\d{2,}", part):
            keep.append(part)
    return " ".join(keep[:4])


def url_shape(url: str) -> dict[str, str]:
    """Host and path shape of a meeting link, with every meeting code, id and parameter removed."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return {"host": "", "path": ""}
    segs = []
    for seg in parts.path.split("/"):
        if not seg:
            continue
        segs.append(seg if seg.lower() in PATH_WORDS else "*")
    host = (parts.hostname or "").lower()
    if host in {"127.0.0.1", "localhost"} and "/mock/" in parts.path:
        host = "test-room"
    return {"host": host, "path": "/" + "/".join(segs[:6])}


def browser_from_user_agent(ua: str) -> dict[str, str]:
    """Browser name and version from a user agent ("Edge 131.0.2903.70", "Chrome 131.0.6778.86")."""
    for name, pat in (("Edge", r"Edg/([\d.]+)"), ("Chrome", r"Chrome/([\d.]+)")):
        m = re.search(pat, ua or "")
        if m:
            return {"name": name, "version": m.group(1)}
    return {"name": "unknown", "version": ""}


_URL = re.compile(r"(?:https?|wss?|zoommtg|msteams)://[^\s\"'<>)]+", re.I)


def clean_reason(text: str, limit: int = 240) -> str:
    """An error message with every link cut to its host (Playwright errors quote the page address)."""
    def host(m: re.Match[str]) -> str:
        shape = url_shape(m.group(0))
        return f"<link {shape['host'] or '?'}{shape['path']}>"
    first = str(text or "").strip().splitlines()[0] if str(text or "").strip() else ""
    return _EMAIL.sub("<email>", _URL.sub(host, first))[:limit]


def _utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class CallTrace:
    """What one bot saw while it joined and while it was in the call (see the module docstring)."""

    def __init__(self, platform: str, selectors_version: str = "", selectors_checked: str = "",
                 element_keys: list[str] | None = None) -> None:
        self.platform = platform
        self.started_at = _utc()
        self.id = f"{platform or 'call'}-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}"
        self._t0 = time.monotonic()
        self.selectors = {"version": selectors_version, "checked": selectors_checked}
        self.element_keys = list(element_keys or [])
        self.environment: dict[str, Any] = {"os": f"{_platform.system()} {_platform.release()}".strip(),
                                            "machine": _platform.machine()}
        self.link: dict[str, str] = {}
        self.events: list[dict[str, Any]] = []
        self.found: dict[str, dict[str, Any]] = {}
        self.looked: set[str] = set()
        self.clicks: dict[str, dict[str, int]] = {}
        self.cues: dict[str, dict[str, Any]] = {}
        self.self_check: dict[str, Any] = {}
        self.counts: dict[str, Any] = {"chat_seen": 0, "chat_sent": 0, "chat_send_failed": 0, "speakers": 0,
                                       "max_participants": None, "audio_chunks": 0, "rejoins": 0}
        self.firsts: dict[str, float] = {}
        self.outline: dict[str, Any] | None = None
        self.outline_reason = ""
        self.outcome = ""
        self.end_reason = ""
        self.ended_at = ""
        self._speakers: set[int] = set()

    # ------------------------------------------------------------------ recording
    def t(self) -> float:
        return round(time.monotonic() - self._t0, 2)

    def step(self, name: str, **detail: Any) -> None:
        if len(self.events) >= MAX_EVENTS:
            return
        ev: dict[str, Any] = {"t": self.t(), "step": name}
        ev.update({k: v for k, v in detail.items() if v not in (None, "")})
        self.events.append(ev)

    def first(self, name: str) -> None:
        self.firsts.setdefault(name, self.t())

    def saw_element(self, key: str, index: int | None) -> None:
        """A lookup of element ``key``: ``index`` is the position of the selector that matched, None for none."""
        self.looked.add(key)
        if index is None:
            return
        rec = self.found.get(key)
        if rec is None:
            self.found[key] = {"selector": index, "first_t": self.t(), "times": 1}
        else:
            rec["times"] += 1
            if index != rec["selector"]:
                rec.setdefault("other_selectors", [])
                if index not in rec["other_selectors"]:
                    rec["other_selectors"].append(index)

    def clicked(self, key: str, ok: bool) -> None:
        c = self.clicks.setdefault(key, {"ok": 0, "failed": 0})
        c["ok" if ok else "failed"] += 1

    def saw_cue(self, key: str, index: int) -> None:
        if key not in self.cues:
            self.cues[key] = {"phrase": index, "first_t": self.t()}
            self.step("page_says", cue=key, phrase=index)

    def speaker(self, name: str) -> None:
        h = hash(name)  # only the number of different speakers is kept
        if h not in self._speakers:
            self._speakers.add(h)
            self.counts["speakers"] = len(self._speakers)
            self.first("speaker")

    def participants(self, count: int | None) -> None:
        if isinstance(count, int):
            prev = self.counts["max_participants"]
            self.counts["max_participants"] = count if prev is None else max(prev, count)

    def count(self, name: str, n: int = 1) -> None:
        self.counts[name] = int(self.counts.get(name) or 0) + n

    def set_outline(self, raw: dict[str, Any] | None, reason: str) -> None:
        """Keep a redacted outline of the page's controls (the raw one comes from ``OUTLINE_JS``)."""
        if not raw:
            return
        self.outline = redact_outline(raw)
        self.outline_reason = reason

    def finish(self, outcome: str, reason: str = "") -> None:
        if not self.ended_at:
            self.outcome = outcome
            self.end_reason = clean_reason(reason)
            self.ended_at = _utc()
            self.step("end", outcome=outcome)

    # ------------------------------------------------------------------ output
    def report(self) -> dict[str, Any]:
        never = sorted(k for k in self.looked if k not in self.found)
        return {
            "id": self.id, "platform": self.platform, "started_at": self.started_at, "ended_at": self.ended_at,
            "outcome": self.outcome, "end_reason": self.end_reason, "selectors": self.selectors,
            "environment": self.environment, "link": self.link, "timeline": self.events,
            "elements_found": self.found, "elements_never_found": never, "clicks": self.clicks,
            "page_said": self.cues, "self_check": self.self_check, "counts": self.counts,
            "first_seen_s": self.firsts, "page_outline": self.outline, "page_outline_reason": self.outline_reason,
        }

    def summary(self) -> str:
        """One log line: outcome, what was found and missed, the call counts."""
        found = ",".join(f"{k}#{v['selector']}" for k, v in sorted(self.found.items()))
        never = ",".join(sorted(k for k in self.looked if k not in self.found))
        missing = ",".join(k for k, v in self.self_check.items() if v is None)
        c = self.counts
        return (f"call report {self.id}: outcome={self.outcome or 'running'} selectors={self.selectors['version']} "
                f"browser={self.environment.get('browser', '')} link={self.link.get('host', '')}{self.link.get('path', '')} "
                f"found=[{found}] never_found=[{never}] self_check_missing=[{missing}] "
                f"cues=[{','.join(sorted(self.cues))}] chat_seen={c['chat_seen']} chat_sent={c['chat_sent']}"
                f"/{c['chat_send_failed']} failed speakers={c['speakers']} max_participants={c['max_participants']} "
                f"audio_chunks={c['audio_chunks']} rejoins={c['rejoins']}")


# In the page: the controls a person could press or type in, plus dialogs. Python redacts every string.
OUTLINE_JS = r"""() => {
  const sel = 'button,[role="button"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],a[href],input,' +
    'textarea,select,[contenteditable="true"],[role="textbox"],[role="dialog"],[role="alertdialog"],[role="alert"],' +
    '[role="region"],iframe,[data-tid],[data-testid]';
  const items = [];
  let total = 0;
  for (const e of document.querySelectorAll(sel)) {
    total++;
    if (items.length >= 400) continue;
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    const role = e.getAttribute('role') || '';
    const pressable = e.tagName === 'BUTTON' || role === 'button' || role === 'menuitem' || role === 'tab' || e.tagName === 'A';
    items.push({
      tag: e.tagName.toLowerCase(), role, type: e.getAttribute('type') || '',
      label: e.getAttribute('aria-label') || '', placeholder: e.getAttribute('placeholder') || '',
      title: e.getAttribute('title') || '',
      text: pressable || role === 'dialog' || role === 'alertdialog' || role === 'alert' ? (e.innerText || '').slice(0, 160) : '',
      tid: e.getAttribute('data-tid') || e.getAttribute('data-testid') || '', elid: e.id || '',
      cls: typeof e.className === 'string' ? e.className : '',
      src_host: e.tagName === 'IFRAME' ? (() => { try { return new URL(e.src).hostname; } catch (_) { return ''; } })() : '',
      visible: r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none',
      disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true',
      checked: e.getAttribute('aria-checked') || e.getAttribute('aria-pressed') || '',
    });
  }
  return {lang: document.documentElement.lang || '', elements: document.getElementsByTagName('*').length,
          controls: total, frames: window.frames.length, items};
}"""

_IFRAME_HOSTS = re.compile(r"(google\.com|gstatic\.com|recaptcha\.net|hcaptcha\.com|microsoft\.com|live\.com|"
                           r"office\.com|zoom\.us|zoomgov\.com|arkoselabs\.com|cloudflare\.com)$")


def redact_outline(raw: dict[str, Any]) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for it in raw.get("items") or []:
        e: dict[str, Any] = {"tag": str(it.get("tag", ""))[:16]}
        for k in ("role", "type"):
            v = scrub_id(str(it.get(k, "")))
            if v:
                e[k] = v
        for k in ("label", "placeholder", "title", "text"):
            v = scrub_label(str(it.get(k, "")))
            if v:
                e[k] = v
        for k, src in (("test_id", "tid"), ("id", "elid"), ("class", "cls")):
            v = scrub_id(str(it.get(src, "")))
            if v:
                e[k] = v
        host = str(it.get("src_host", "")).lower()
        if host:
            e["frame_host"] = host if _IFRAME_HOSTS.search(host) else "other"
        if it.get("checked") in ("true", "false", "mixed"):
            e["checked"] = it["checked"]
        if it.get("disabled"):
            e["disabled"] = True
        e["visible"] = bool(it.get("visible"))
        if len(e) <= 2 and not e.get("frame_host"):
            continue  # a bare <div data-tid="123"> or an unlabeled link tells us nothing
        key = json.dumps(e, sort_keys=True)
        if key in seen:
            continue
        seen.add(key)
        items.append(e)
    items.sort(key=lambda e: not e["visible"])  # what the person would see first
    return {"lang": scrub_id(str(raw.get("lang", ""))), "elements": raw.get("elements"),
            "controls": raw.get("controls"), "frames": raw.get("frames"), "items": items[:MAX_OUTLINE],
            "cut": max(0, len(items) - MAX_OUTLINE)}


# ---------------------------------------------------------------------- registry and reports
_RECENT: deque[CallTrace] = deque(maxlen=MAX_TRACES)


def start_trace(platform: str, selectors_version: str = "", selectors_checked: str = "",
                element_keys: list[str] | None = None) -> CallTrace:
    tr = CallTrace(platform, selectors_version, selectors_checked, element_keys)
    _RECENT.append(tr)
    return tr


def recent() -> list[CallTrace]:
    return list(_RECENT)


def clear() -> None:
    _RECENT.clear()


def build_report(traces: list[CallTrace] | None = None, app: dict[str, Any] | None = None) -> dict[str, Any]:
    traces = recent() if traces is None else traces
    return {
        "lumi_call_report": REPORT_VERSION,
        "created_at": _utc(),
        "about": "What Lumi saw while joining and during recent calls. No audio, transcript, chat text, names, "
                 "meeting links or screenshots are in this file.",
        "app": {k: str(v)[:40] for k, v in (app or {}).items() if k in {"version", "engine_version", "channel"}},
        "calls": [t.report() for t in reversed(traces)],
    }


def save_reports(folder: Path, app: dict[str, Any] | None = None) -> Path:
    """Write the recent traces to ``folder/lumi-call-report-<time>.json`` and return the file."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"lumi-call-report-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}.json"
    path.write_text(json.dumps(build_report(app=app), indent=2, ensure_ascii=False), encoding="utf-8")
    return path


__all__ = ["CallTrace", "OUTLINE_JS", "build_report", "browser_from_user_agent", "clear", "recent",
           "clean_reason", "redact_outline", "save_reports", "scrub_id", "scrub_label", "start_trace", "url_shape"]

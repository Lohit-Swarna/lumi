"""Transcript and summary exports (Markdown, plain text, SRT, JSON)."""
from __future__ import annotations

import json
from typing import Any

from .db import Interaction, Meeting, Segment


def _ts(seconds: float, srt: bool = False) -> str:
    seconds = max(0.0, seconds)
    h, rem = divmod(int(seconds), 3600)
    m, s = divmod(rem, 60)
    if srt:
        ms = int(round((seconds - int(seconds)) * 1000))
        return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def to_markdown(m: Meeting, segments: list[Segment], interactions: list[Interaction]) -> str:
    out = [f"# {m.title or 'Meeting'}", ""]
    out.append(f"- Platform: {m.platform}  ")
    out.append(f"- Link: {m.url}  ")
    if m.started_at:
        out.append(f"- Started: {m.started_at:%Y-%m-%d %H:%M} UTC  ")
    if m.ended_at:
        out.append(f"- Ended: {m.ended_at:%Y-%m-%d %H:%M} UTC  ")
    out.append("")
    s = m.summary or {}
    if s:
        out += ["## Summary", "", s.get("overview", ""), ""]
        for key, label in (("key_points", "Key points"), ("decisions", "Decisions"), ("open_questions", "Open questions")):
            if s.get(key):
                out += [f"### {label}", *[f"- {x}" for x in s[key]], ""]
        if s.get("action_items"):
            out += ["### Action items"]
            for a in s["action_items"]:
                who = f"**{a.get('owner')}**: " if a.get("owner") else ""
                due = f" (due {a['due']})" if a.get("due") else ""
                out.append(f"- [ ] {who}{a.get('task', '')}{due}")
            out.append("")
    if interactions:
        out += ["## Questions answered by the assistant", ""]
        for it in interactions:
            out += [f"**Q ({it.asked_by or it.channel}):** {it.question}", "", f"**A:** {it.answer}", ""]
            for src in it.sources or []:
                out.append(f"- [{src['index']}] [{src['title']}]({src['url']})")
            out.append("")
    out += ["## Transcript", ""]
    for seg in segments:
        tag = " (chat)" if seg.source == "chat" else ""
        out.append(f"**[{_ts(seg.offset_s)}] {seg.speaker}{tag}:** {seg.text}  ")
        if seg.translation:
            out.append(f"  _{seg.translation}_  ")
    return "\n".join(out).strip() + "\n"


def to_text(segments: list[Segment]) -> str:
    return "\n".join(f"[{_ts(s.offset_s)}] {s.speaker}: {s.text}" for s in segments) + "\n"


def to_srt(segments: list[Segment]) -> str:
    out: list[str] = []
    n = 0
    for s in segments:
        if s.source != "audio":
            continue
        n += 1
        end = s.offset_s + max(s.duration_s, 1.0)
        out += [str(n), f"{_ts(s.offset_s, True)} --> {_ts(end, True)}", s.text, ""]
    return "\n".join(out)


def to_json(m: Meeting, segments: list[Segment], interactions: list[Interaction]) -> str:
    data: dict[str, Any] = {"meeting": m.to_dict(), "segments": [s.to_dict() for s in segments],
                            "interactions": [i.to_dict() for i in interactions]}
    return json.dumps(data, indent=2, ensure_ascii=False)

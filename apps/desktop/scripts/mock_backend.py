"""Mock of Lumi's engine for desktop-app development and tests (no models needed).

Implements the parts of docs/architecture/interfaces.md the desktop app uses: health, settings
(with the v2 `companion` section), first-run setup with simulated downloads and `setup_progress`
events, companion detections + respond, the event WebSocket and the session stream (it records
the PCM it receives so tests can check rate and energy).

    pip install fastapi "uvicorn[standard]"
    python scripts/mock_backend.py --port 8000 [--ready] [--speed 40]

Test helpers (not part of the contract):
    POST /mock/detect {"app", "title", "url"}   report a detection as the extension would
    GET  /mock/stream-stats                      what the session streams received
    POST /mock/answer {"question", "answer"}     publish an answer in the live meeting
    POST /mock/reset-setup                       mark every model as missing again
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import struct
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse
import uvicorn

app = FastAPI()


def now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.isoformat().replace("+00:00", "Z")


SETTINGS: dict[str, Any] = {
    "assistant": {"bot_name": "Lumi", "response_policy": "suggest", "voice_replies": False, "chat_replies": True},
    "models": {"whisper_model": "small"},
    "privacy": {"retention_days": 0, "require_consent": True},
    "companion": {
        "join_policy": "ask", "join_mode": "listen_local",
        "apps": {k: "inherit" for k in ["google_meet", "teams", "zoom", "webex", "slack", "other"]},
        "snooze_until": None, "ask_timeout_s": 45, "remind_consent": True, "calendar_ics_urls": [],
        "show_companion": True, "launch_at_login": True,
    },
}

PROFILES = {
    "standard": [("llm", 2_497_000_000), ("whisper", 486_000_000), ("embedding", 84_000_000), ("voice", 63_500_000), ("vad", 2_300_000)],
    "light": [("llm", 1_107_000_000), ("whisper", 145_000_000), ("embedding", 84_000_000), ("voice", 63_500_000), ("vad", 2_300_000)],
}
STATE: dict[str, Any] = {"profile": "standard", "components": {}, "task": None, "speed": 40_000_000}
DETECTIONS: dict[str, dict[str, Any]] = {}
MEETINGS: dict[str, dict[str, Any]] = {}
STREAMS: dict[str, dict[str, Any]] = {}
SUBSCRIBERS: set[WebSocket] = set()


def components() -> dict[str, dict[str, Any]]:
    comps = STATE["components"]
    for cid, size in PROFILES[STATE["profile"]]:
        c = comps.get(cid)
        if c is None or c["size_bytes"] != size:
            comps[cid] = {"id": cid, "name": cid, "description": "", "size_bytes": size, "downloaded_bytes": 0, "status": "missing"}
    for cid in list(comps):
        if cid not in dict(PROFILES[STATE["profile"]]):
            del comps[cid]
    return comps


def ready() -> bool:
    return all(c["status"] == "ready" for c in components().values())


async def publish(kind: str, data: Any, meeting_id: str = "") -> None:
    msg = json.dumps({"type": kind, "meeting_id": meeting_id, "data": data})
    for ws in list(SUBSCRIBERS):
        try:
            await ws.send_text(msg)
        except Exception:
            SUBSCRIBERS.discard(ws)


# --------------------------------------------------------------------------- basics
@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": ready(), "version": "mock", "llm": {"backend": "llamacpp", "ok": ready(), "model": "mock",
            **({} if ready() else {"error": "model not downloaded"})}}


@app.get("/api/auth/status")
async def auth_status() -> dict[str, Any]:
    return {"auth_required": False, "password_login": False}


@app.get("/api/config")
async def config() -> dict[str, Any]:
    return {"bot_name": "Lumi"}


def merge(dst: dict[str, Any], src: dict[str, Any]) -> None:
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            merge(dst[k], v)
        else:
            dst[k] = v


@app.get("/api/settings")
async def get_settings() -> dict[str, Any]:
    return SETTINGS


@app.put("/api/settings")
async def put_settings(request: Request) -> dict[str, Any]:
    merge(SETTINGS, await request.json())
    return SETTINGS


@app.get("/", response_class=HTMLResponse)
async def dashboard() -> str:
    return ("<!doctype html><title>Lumi</title><body style='background:#0b0b0e;color:#f3f0ea;font-family:system-ui;padding:48px'>"
            "<h1>Lumi dashboard (mock)</h1><p>The real dashboard is served by the engine.</p></body>")


# --------------------------------------------------------------------------- setup
@app.get("/api/setup/status")
async def setup_status() -> dict[str, Any]:
    order = [cid for cid, _ in PROFILES[STATE["profile"]]]
    comps = components()
    return {"ready": ready(), "profile": STATE["profile"], "disk_free_bytes": 212_000_000_000,
            "components": [comps[c] for c in order]}


@app.get("/api/setup/about")
async def setup_about() -> dict[str, Any]:
    return {"components": [
        {"technical_name": "Qwen3 4B Instruct (GGUF Q4_K_M)", "license": "Apache-2.0"},
        {"technical_name": "faster-whisper small (CTranslate2)", "license": "MIT"},
    ], "mirror": False}


async def downloader() -> None:
    try:
        for cid, _ in PROFILES[STATE["profile"]]:
            c = components()[cid]
            if c["status"] == "ready":
                continue
            c["status"] = "downloading"
            await publish("setup_progress", c)
            while c["downloaded_bytes"] < c["size_bytes"]:
                await asyncio.sleep(0.25)
                c["downloaded_bytes"] = min(c["size_bytes"], c["downloaded_bytes"] + STATE["speed"] // 4)
                await publish("setup_progress", c)
            c["status"] = "verifying"
            await publish("setup_progress", c)
            await asyncio.sleep(0.4)
            c["status"] = "ready"
            await publish("setup_progress", c)
        await publish("setup_done", {"ready": ready()})
    except asyncio.CancelledError:
        for c in components().values():
            if c["status"] in ("queued", "downloading", "verifying"):
                c["status"] = "missing"
                await publish("setup_progress", c)
        raise


@app.post("/api/setup/install", status_code=202)
async def setup_install(request: Request) -> dict[str, Any]:
    body = {}
    try:
        body = await request.json()
    except Exception:
        pass
    if body and body.get("profile") in PROFILES:
        STATE["profile"] = body["profile"]
    if STATE["task"] and not STATE["task"].done():
        return {"started": True, "profile": STATE["profile"], "components": []}
    for c in components().values():
        if c["status"] != "ready":
            c["status"] = "queued"
            await publish("setup_progress", c)
    STATE["task"] = asyncio.create_task(downloader())
    return {"started": True, "profile": STATE["profile"], "components": [c for c in components()]}


@app.post("/api/setup/cancel")
async def setup_cancel() -> dict[str, Any]:
    t = STATE["task"]
    if t and not t.done():
        t.cancel()
        return {"cancelled": True}
    return {"cancelled": False}


@app.post("/mock/reset-setup")
async def reset_setup() -> dict[str, Any]:
    STATE["components"] = {}
    return {"ok": True}


# --------------------------------------------------------------------------- companion
def decision_for(app_name: str) -> tuple[str, str]:
    c = SETTINGS["companion"]
    snooze = c.get("snooze_until")
    if snooze and datetime.fromisoformat(snooze.replace("Z", "+00:00")) > now():
        return "ignore", "paused"
    pol = c["apps"].get(app_name, "inherit")
    pol = c["join_policy"] if pol == "inherit" else pol
    return {"ask": ("ask", "policy ask"), "auto": ("join", "policy auto"), "calendar": ("ask", "not on calendar"),
            "quiet": ("quiet", "policy quiet"), "never": ("ignore", "policy never")}[pol]


@app.post("/api/companion/detections")
async def report(request: Request) -> dict[str, Any]:
    body = await request.json()
    key = (body.get("app"), body.get("url") or body.get("title"))
    for d in DETECTIONS.values():
        if d["_key"] == key and now() - datetime.fromisoformat(d["created_at"].replace("Z", "+00:00")) < timedelta(minutes=10):
            return {k: v for k, v in d.items() if not k.startswith("_")}
    decision, reason = decision_for(body.get("app", "other"))
    d = {"id": uuid.uuid4().hex[:12], "source": body.get("source", "desktop"), "app": body.get("app", "other"),
         "title": body.get("title") or "", "url": body.get("url") or "", "decision": decision, "reason": reason,
         "expires_at": iso(now() + timedelta(seconds=SETTINGS["companion"]["ask_timeout_s"])),
         "created_at": iso(now()), "status": "ignored" if decision == "ignore" else "pending", "_key": key}
    DETECTIONS[d["id"]] = d
    pub = {k: v for k, v in d.items() if not k.startswith("_")}
    await publish("meeting_detected", pub)
    return pub


@app.post("/mock/detect")
async def mock_detect(request: Request) -> dict[str, Any]:
    body = await request.json()
    body.setdefault("source", "extension")
    class R:  # minimal stand-in for Request.json
        async def json(self_inner):  # noqa: N805
            return body
    return await report(R())  # type: ignore[arg-type]


@app.get("/api/companion/detections")
async def list_detections(active: bool = False) -> list[dict[str, Any]]:
    items = [{k: v for k, v in d.items() if not k.startswith("_")} for d in DETECTIONS.values()]
    return [d for d in items if not active or d["status"] == "pending"]


@app.post("/api/companion/detections/{did}/respond")
async def respond(did: str, request: Request) -> dict[str, Any]:
    d = DETECTIONS.get(did)
    if d is None:
        raise HTTPException(404, "Detection not found")
    body = await request.json()
    action = body.get("action")
    out: dict[str, Any] = {}
    if action in ("join", "always_app"):
        if action == "always_app":
            SETTINGS["companion"]["apps"][d["app"]] = "auto"
        mode = body.get("mode") or SETTINGS["companion"]["join_mode"]
        mid = uuid.uuid4().hex[:10]
        m = {"id": mid, "title": d["title"] or "Meeting", "url": d["url"], "platform": d["app"], "mode": "local",
             "status": "in_meeting", "response_policy": "silent" if d["decision"] == "quiet" else "suggest",
             "created_at": iso(now())}
        MEETINGS[mid] = m
        d.update(status="joined", meeting_id=mid, mode=mode)
        out = {"meeting": m}
        if mode == "listen_local":
            out["stream_url"] = f"/api/extension/sessions/{mid}/stream"
    elif action == "never_app":
        SETTINGS["companion"]["apps"][d["app"]] = "never"
        d["status"] = "declined"
    elif action == "snooze":
        SETTINGS["companion"]["snooze_until"] = iso(now() + timedelta(minutes=body.get("snooze_minutes") or 60))
        d["status"] = "declined"
    else:
        d["status"] = "declined"
    pub = {k: v for k, v in d.items() if not k.startswith("_")}
    await publish("detection_updated", pub)
    return {"detection": pub, **out}


# --------------------------------------------------------------------------- meetings
@app.post("/api/meetings/{mid}/stop")
async def stop(mid: str) -> dict[str, Any]:
    m = MEETINGS.get(mid)
    if m is None:
        raise HTTPException(404)
    m["status"] = "ended"
    await publish("status", m, mid)
    return m


def interaction(mid: str | None, question: str, answer: str) -> dict[str, Any]:
    return {"id": int(time.time() * 1000) % 10_000_000, "meeting_id": mid, "created_at": iso(now()), "channel": "dashboard",
            "asked_by": "you", "question": question, "answer": answer, "status": "answered",
            "sources": [{"index": 1, "title": "Example source", "url": "https://en.wikipedia.org/wiki/Meeting", "domain": "en.wikipedia.org",
                         "snippet": "", "score": 0.9, "engine": "wikipedia"}],
            "used_search": True, "grounded": True, "latency_ms": 900}


@app.post("/api/meetings/{mid}/ask")
async def ask_meeting(mid: str, request: Request) -> dict[str, Any]:
    body = await request.json()
    await publish("thinking", {"question": body["question"], "asker": "you", "channel": "dashboard"}, mid)
    await asyncio.sleep(0.8)
    it = interaction(mid, body["question"], f"Here is what I found about that [1]. My take: it is worth a follow-up.")
    await publish("interaction", it, mid)
    return it


@app.post("/api/assistant/ask")
async def ask(request: Request) -> dict[str, Any]:
    body = await request.json()
    await asyncio.sleep(0.6)
    it = interaction(None, body["question"], "A meeting is a gathering of people to discuss things [1].")
    return {"answer": it["answer"], "sources": it["sources"], "used_search": True, "grounded": True, "latency_ms": 600}


@app.post("/mock/answer")
async def mock_answer(request: Request) -> dict[str, Any]:
    body = await request.json()
    live = [m for m in MEETINGS.values() if m["status"] == "in_meeting"]
    if not live:
        raise HTTPException(409, "no live meeting")
    it = interaction(live[-1]["id"], body.get("question", "Question?"), body.get("answer", "Answer [1]."))
    await publish("interaction", it, live[-1]["id"])
    return it


# --------------------------------------------------------------------------- websockets
@app.websocket("/api/ws")
async def events(ws: WebSocket) -> None:
    await ws.accept()
    SUBSCRIBERS.add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        SUBSCRIBERS.discard(ws)


@app.websocket("/api/extension/sessions/{mid}/stream")
async def stream(ws: WebSocket, mid: str) -> None:
    await ws.accept()
    st = STREAMS.setdefault(mid, {"bytes": 0, "frames": 0, "first": None, "last": None, "rms": [], "connections": 0, "stopped": False})
    st["connections"] += 1
    try:
        while True:
            msg = await ws.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            if msg.get("bytes") is not None:
                b = msg["bytes"]
                t = time.time()
                st["first"] = st["first"] or t
                st["last"] = t
                st["bytes"] += len(b)
                st["frames"] += 1
                n = len(b) // 2
                if n:
                    samples = struct.unpack(f"<{n}h", b[: n * 2])
                    st["rms"].append((round(t, 3), math.sqrt(sum(s * s for s in samples) / n) / 32768.0))
                    st["rms"] = st["rms"][-600:]
            elif msg.get("text"):
                data = json.loads(msg["text"])
                if data.get("type") == "stop":
                    st["stopped"] = True
                    m = MEETINGS.get(mid)
                    if m:
                        m["status"] = "ended"
                        await publish("status", m, mid)
                        await ws.send_text(json.dumps({"type": "status", "meeting_id": mid, "data": m}))
                    break
    except WebSocketDisconnect:
        pass


@app.get("/mock/stream-stats")
async def stream_stats() -> dict[str, Any]:
    out = {}
    for mid, st in STREAMS.items():
        dur = (st["last"] - st["first"]) if st["first"] and st["last"] else 0
        out[mid] = {**st, "duration_s": dur, "samples": st["bytes"] // 2}
    return out


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--ready", action="store_true", help="start with every model downloaded")
    p.add_argument("--speed", type=float, default=40, help="simulated download speed in MB/s")
    a = p.parse_args()
    STATE["speed"] = int(a.speed * 1_000_000)
    if a.ready:
        for c in components().values():
            c.update(status="ready", downloaded_bytes=c["size_bytes"])
    uvicorn.run(app, host="127.0.0.1", port=a.port, log_level="warning")


if __name__ == "__main__":
    main()

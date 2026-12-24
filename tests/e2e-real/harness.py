#!/usr/bin/env python3
"""Lumi real-model harness: the whole engine with real models on a scripted multi-speaker conversation.

What it runs (each part is reported as REAL or STAND-IN in the JSON report, never silently swapped):

* **language model**: the bundled llama.cpp ``llama-server`` (found like the desktop app finds it:
  ``--llama-server``, ``MA_LLAMA_SERVER_BINARY``, the desktop sidecar in ``apps/desktop/src-tauri/binaries``,
  or ``llama-server`` on PATH) with
  - ``--model`` (+ ``--mmproj``) GGUF files you already have, or
  - ``--download standard|light``: the app's own setup manager downloads the profile's model (Qwen3-VL,
    with its vision projector) exactly as the desktop app does, or
  - ``--vocab ggml-vocab-*.gguf``: a tiny RANDOM-WEIGHT model built from a llama.cpp vocabulary file
    (plumbing only: its answers are gibberish, so quality checks are reported as "not graded").
* **speech recognition**: faster-whisper with ``--whisper <model folder or name>`` (or downloaded with
  ``--download``); without a model the transcripts are scripted (STAND-IN; the word error rate is then
  not measured).
* **speech for the conversation**: Piper (``--piper`` binary + ``--piper-voice`` .onnx) when given, else
  espeak-ng with a different voice per speaker. The audio is written to ``conversation-*.wav``.
* **paths**: ``local`` streams the conversation through the real stream protocol (WebSocket, tagged
  ``mic``/``system`` frames, as the desktop app does); ``bot`` starts the real meeting bot (headless
  Chromium, ``--browser`` or ``MA_BROWSER_EXECUTABLE``) in the bundled mock Google Meet room, where each line is
  played as that participant's voice with their tile highlighted.

Checks: word error rate under ``--max-wer`` (real whisper only), Lumi answers the addressed question, notes and
action items appear, a doc is drafted, the recap works, the screen request gets an honest answer, "stop
listening" ends the session, speakers are attributed; latencies (model start, transcription per utterance,
answers, doc drafting, stop) go to the report.

    .venv/bin/python tests/e2e-real/harness.py --vocab /tmp/vocab-dl/ggml-vocab-qwen2.gguf --paths local,bot
    .venv/bin/python tests/e2e-real/harness.py --download light --paths local,bot      # with network access
    .venv/bin/python tests/e2e-real/harness.py --model Qwen3VL-2B-Instruct-Q8_0.gguf \\
        --mmproj mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf --whisper ~/models/faster-whisper-base

Exit code 0 when every graded check passed. The report path is printed at the end.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
API = ROOT / "services" / "api"
sys.path.insert(0, str(API))

import numpy as np  # noqa: E402

SR = 16000
ESPEAK_VOICES = ["en-us+f3", "en-gb", "en-us+m3", "en-us+f2", "en-us+m1"]


# ============================================================================ helpers
def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def words(text: str) -> list[str]:
    text = text.lower().replace("'", "")
    return re.findall(r"[a-z0-9]+", text)


def wer(ref: list[str], hyp: list[str]) -> float:
    """Word error rate (substitutions + deletions + insertions) / reference words."""
    if not ref:
        return 0.0 if not hyp else 1.0
    prev = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        cur = [i] + [0] * len(hyp)
        for j, h in enumerate(hyp, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r != h))
        prev = cur
    return prev[-1] / len(ref)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def find_llama_server(given: str) -> tuple[str | None, str]:
    """(binary, lib dir) the way the desktop app's sidecar layout has them."""
    for cand in (given, os.environ.get("MA_LLAMA_SERVER_BINARY", "")):
        if cand and Path(cand).is_file():
            libs = Path(cand).parent / Path(cand).name.replace("llama-server-", "llama-libs-")
            return cand, str(libs) if libs.is_dir() and libs != Path(cand).parent else ""
    bins = ROOT / "apps" / "desktop" / "src-tauri" / "binaries"
    for b in sorted(bins.glob("llama-server-*")):
        if b.is_file() and os.access(b, os.X_OK):
            libs = bins / b.name.replace("llama-server-", "llama-libs-")
            return str(b), str(libs) if libs.is_dir() else ""
    found = shutil.which("llama-server")
    return found, ""


def find_vocab(given: str) -> str | None:
    for cand in (given, os.environ.get("MA_TEST_LLAMA_VOCAB", ""), "/tmp/vocab-dl/ggml-vocab-qwen2.gguf",
                 "/tmp/vocab-dl/ggml-vocab-llama-spm.gguf"):
        if cand and Path(cand).is_file():
            return cand
    return None


# ============================================================================ speech for the conversation
class Voices:
    def __init__(self, piper: str, piper_voice: str):
        self.piper = piper if piper and (shutil.which(piper) or Path(piper).is_file()) else ""
        self.piper_voice = piper_voice if piper_voice and Path(piper_voice).is_file() else ""
        self.espeak = shutil.which("espeak-ng") or shutil.which("espeak")
        if self.piper and self.piper_voice:
            self.engine = "piper"
        elif self.espeak:
            self.engine = "espeak-ng"
        else:
            raise SystemExit("No speech synthesizer: install espeak-ng or pass --piper and --piper-voice")
        self.by_speaker: dict[str, int] = {}

    def synth(self, speaker: str, text: str) -> np.ndarray:
        from app.speech.audio import read_wav_bytes, resample
        idx = self.by_speaker.setdefault(speaker, len(self.by_speaker))
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "line.wav"
            if self.engine == "piper":
                scale = 1.0 + 0.08 * (idx % 3)  # one voice: tell speakers apart by pace
                subprocess.run([self.piper, "--model", self.piper_voice, "--output_file", str(out),
                                "--length_scale", f"{scale:.2f}"], input=text.encode(), check=True,
                               capture_output=True)
            else:
                subprocess.run([self.espeak, "-v", ESPEAK_VOICES[idx % len(ESPEAK_VOICES)], "-s", "155",
                                "-w", str(out), text], check=True, capture_output=True)
            audio, rate = read_wav_bytes(out.read_bytes())
        return resample(audio, rate, SR).astype(np.float32)


def wav_bytes(audio: np.ndarray) -> bytes:
    import io
    import wave
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm)
    return buf.getvalue()


# ============================================================================ the engine with real parts
class Engine:
    def __init__(self, args: argparse.Namespace, work: Path):
        self.args = args
        self.work = work
        self.report: dict[str, Any] = {"components": {}, "notes": []}

    async def prepare(self) -> None:
        from app.config import Settings
        a = self.args
        binary, libs = find_llama_server(a.llama_server)
        if not binary:
            raise SystemExit("No llama-server found (pass --llama-server or run apps/desktop/scripts/fetch-llama-server.sh)")
        ver = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=30,
                             env={**os.environ, **({"LD_LIBRARY_PATH": libs} if libs else {})})
        self.report["components"]["llama_server"] = {"real": True, "binary": binary,
                                                     "version": (ver.stdout + ver.stderr).strip().splitlines()[-2:]}
        model, mmproj, mode = a.model, a.mmproj, "given"
        whisper = a.whisper
        if not model and a.download:
            model, mmproj, wdir = await self._download(a.download)
            mode = f"downloaded ({a.download} profile)" if model else mode
            whisper = whisper or wdir or ""
        tiny = False
        if not model:
            vocab = find_vocab(a.vocab)
            if not vocab:
                raise SystemExit("No model: pass --model, --download (needs network) or --vocab ggml-vocab-*.gguf")
            sys.path.insert(0, str(API / "tests" / "tools"))
            from make_tiny_gguf import make_tiny_gguf
            model = str(make_tiny_gguf(vocab, self.work / "tiny-random.gguf", n_ctx=8192))
            tiny, mode = True, f"tiny random-weight model built from {Path(vocab).name}"
        self.tiny = tiny
        self.report["components"]["language_model"] = {
            "real": not tiny, "file": Path(model).name, "vision_projector": Path(mmproj).name if mmproj else None,
            "how": mode, "quality_graded": not tiny}
        stt_backend, whisper_model = "fake", ""
        if whisper:
            try:
                import faster_whisper  # noqa: F401
                p = Path(whisper).expanduser()
                if p.is_dir() and (p / "model.bin").is_file():
                    stt_backend, whisper_model = "faster-whisper", str(p)
                elif not p.exists() and re.fullmatch(r"[\w.-]+", whisper):
                    stt_backend, whisper_model = "faster-whisper", whisper  # a model name: faster-whisper fetches it
            except ImportError:
                self.report["notes"].append("faster-whisper is not installed")
        self.real_stt = stt_backend == "faster-whisper"
        self.report["components"]["speech_recognition"] = {
            "real": self.real_stt, "model": whisper_model or None,
            "how": "faster-whisper" if self.real_stt else "scripted transcripts (no whisper model on this machine)"}
        self.settings = Settings(
            data_dir=self.work / "data", llm_backend="llamacpp", llama_server_binary=binary, llama_lib_dir=libs,
            llama_model_path=model, llama_embedding_model_path=model if tiny else "",
            embedding_backend="llamacpp" if tiny else "none", llama_ctx_size=a.ctx, llama_start_timeout_s=600,
            stt_backend=stt_backend, whisper_model=whisper_model or "small", whisper_device="cpu",
            tts_backend="fake", search_backend="none", vad_engine=a.vad,
            browser_executable=a.browser or os.environ.get("MA_BROWSER_EXECUTABLE", ""),
            browser_headless=True, join_timeout_s=60, summary_refresh_segments=3, followup_window_s=4.0,
            render_js=False)
        if mmproj:
            os.environ["MA_LLAMA_MMPROJ_PATH"] = str(mmproj)
        else:
            os.environ.pop("MA_LLAMA_MMPROJ_PATH", None)

    async def _download(self, profile: str) -> tuple[str, str, str]:
        """The app's own setup manager (resumable, hash-recorded) fetches the profile's model + whisper."""
        from app.config import Settings
        from app.setup import SetupManager
        sm = SetupManager(Settings(data_dir=self.work / "dl", llm_backend="llamacpp", model_profile=profile),
                          required=lambda: ["llm", "whisper"])
        try:
            sm.install(["llm", "whisper"])
            await sm.wait()
        except Exception as e:  # noqa: BLE001
            self.report["notes"].append(f"download failed: {type(e).__name__}: {str(e)[:200]}")
            log(f"download failed ({e}); falling back")
            return "", "", ""
        comps = {c["id"]: c for c in sm.components()}
        if comps["llm"]["status"] != "ready":
            self.report["notes"].append(f"download did not finish: {comps['llm'].get('error', comps['llm']['status'])}")
            return "", "", ""
        w = sm.whisper_dir(sm.variant_for("whisper") or "")
        return str(sm.llm_path()), str(sm.mmproj_path() or ""), str(w or "")

    def services(self, script_texts: list[str]):  # noqa: ANN201
        from app.services.container import build_services
        from app.speech.stt import FakeSTT
        svc = build_services(self.settings)
        svc.runtime.update({"tools": {"web_search": "never"},  # offline: no web in this harness
                            "assistant": {"voice_replies": False, "chat_replies": True, "response_policy": "auto"},
                            "audio": {"vad_engine": self.args.vad}})
        if not self.real_stt:
            svc.stt = FakeSTT(list(script_texts))
        return svc


# ============================================================================ runs
async def wait_for(pred, timeout: float, step: float = 0.2):  # noqa: ANN001,ANN201
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        v = pred()
        if asyncio.iscoroutine(v):
            v = await v
        if v:
            return v
        await asyncio.sleep(step)
    return None


class Run:
    """One path (local or bot) over the conversation."""

    def __init__(self, engine: Engine, conv: dict[str, Any], voices: Voices, path: str):
        self.engine = engine
        self.conv = conv
        self.voices = voices
        self.path = path
        self.checks: list[dict[str, Any]] = []
        self.latency: dict[str, Any] = {}
        self.events: list[dict[str, Any]] = []

    def check(self, name: str, ok: bool | None, detail: str = "", graded: bool = True) -> None:
        status = "pass" if ok else ("fail" if ok is not None else "skipped")
        if ok is not None and not graded:
            status = "not graded" if not ok else "pass"
        self.checks.append({"check": name, "status": status, "detail": detail})
        log(f"  [{self.path}] {name}: {status} {('- ' + detail) if detail else ''}")

    async def start_server(self, svc):  # noqa: ANN001
        import uvicorn

        from app.main import create_app
        port = free_port()
        svc.settings.public_base_url = f"http://127.0.0.1:{port}"
        self.app = create_app(services=svc)
        self.server = uvicorn.Server(uvicorn.Config(self.app, host="127.0.0.1", port=port, log_level="warning",
                                                    lifespan="on", ws="websockets"))
        self.server_task = asyncio.create_task(self.server.serve())
        await wait_for(lambda: self.server.started, 60)
        self.base = f"http://127.0.0.1:{port}"
        orig = svc.bus.publish

        def publish(channel, kind, data):  # noqa: ANN001
            self.events.append({"t": time.monotonic(), "meeting_id": channel, "type": kind, "data": data})
            orig(channel, kind, data)
        svc.bus.publish = publish
        self.svc = svc

    async def stop_server(self) -> None:
        self.server.should_exit = True
        await asyncio.wait_for(self.server_task, 120)

    async def warm_model(self) -> None:
        t0 = time.perf_counter()
        await self.svc.local_runtime.chat.ensure()
        self.latency["model_start_s"] = round(time.perf_counter() - t0, 2)
        self.latency["vision_projector_loaded"] = self.svc.local_runtime.chat.mmproj_path is not None

    # ------------------------------------------------------------------ conversation driving
    async def wait_line(self, line: dict[str, Any], mid: str, t_said: float, n_answers: int) -> None:
        w = line.get("wait")
        if w == "answer":
            ok = await wait_for(lambda: len(self.svc.db.interactions(mid)) > n_answers, self.engine.args.answer_timeout)
            if ok:
                self.latency.setdefault("answer_after_line_s", []).append(round(time.monotonic() - t_said, 2))
        elif w == "artifact":
            arts = await wait_for(lambda: [a for a in self.svc.db.artifacts(mid) if a.status in ("ready", "failed")],
                                  self.engine.args.answer_timeout)
            if arts:
                self.latency["doc_ready_after_line_s"] = round(time.monotonic() - t_said, 2)
        elif w == "ended":
            ev = await wait_for(lambda: [e for e in self.events if e["type"] == "stopped_listening"
                                         and e["meeting_id"] == mid], 60, step=0.05)
            if ev:  # from the end of the spoken words to "stopped" (speech detection + transcription included)
                self.latency["stop_words_to_stopped_s"] = round(ev[0]["t"] - t_said, 2)
            m = await wait_for(lambda: (x := self.svc.db.get_meeting(mid)) and x.status in ("ended", "failed") and x, 300)
            if m:
                self.latency["stop_to_ended_s"] = round(time.monotonic() - t_said, 2)
        else:
            await asyncio.sleep(0.3)

    # ------------------------------------------------------------------ results
    def grade(self, mid: str, spoken: list[dict[str, Any]], expected_speakers: list[str]) -> None:
        db = self.svc.db
        m = db.get_meeting(mid)
        segs = [s for s in db.segments(mid) if s.source == "audio"]
        its = db.interactions(mid)
        arts = db.artifacts(mid)
        tiny = self.engine.tiny
        real_stt = self.engine.real_stt
        # transcript
        ref = [w for line in spoken for w in words(line["text"])]
        hyp = [w for s in segs for w in words(s.text)]
        rate = wer(ref, hyp)
        self.latency["word_error_rate"] = round(rate, 3) if real_stt else None
        self.check("transcript word error rate", rate <= self.engine.args.max_wer if real_stt else None,
                   f"WER {rate:.1%} over {len(ref)} words (max {self.engine.args.max_wer:.0%})" if real_stt
                   else "scripted transcripts: no speech model on this machine")
        self.check("every line was heard (utterances >= lines)", len(segs) >= len(spoken),
                   f"{len(segs)} utterance(s) for {len(spoken)} line(s)")
        # speakers
        got = [s.speaker for s in segs]
        if len(got) == len(expected_speakers):
            agree = sum(a == b for a, b in zip(got, expected_speakers)) / max(1, len(got))
            self.check("speaker attribution", agree >= 0.8, f"{agree:.0%} of {len(got)} lines: {got}")
        else:
            self.check("speaker attribution", None, f"segmentation differs from the script ({len(got)} vs "
                                                    f"{len(expected_speakers)}): {got}")
        # the addressed question
        q = [i for i in its if "capital" in i.question.lower()]
        self.check("Lumi answers the addressed question", bool(q and q[0].answer.strip()),
                   f"answer: {q[0].answer[:120]!r} in {q[0].latency_ms} ms" if q else "no answer stored")
        if q:
            self.latency["answer_latency_ms"] = q[0].latency_ms
            self.check("the answer is right (Lisbon)", "lisbon" in q[0].answer.lower(), q[0].answer[:120],
                       graded=not tiny)
        # notes and action items
        notes = (m.running_summary or "").strip()
        self.check("notes appear", bool(notes), f"{len(notes)} chars", graded=not tiny)
        items = list(m.action_items or [])
        self.check("action items appear", len(items) >= 1, "; ".join(i.get("text", "") for i in items)[:200],
                   graded=not tiny)
        if items and not tiny:
            texts = " ".join(i.get("text", "").lower() for i in items)
            self.check("action items match what was said (venue, budget)",
                       "venue" in texts and "budget" in texts, texts[:200])
        # doc
        doc = [a for a in arts if a.kind == "doc"]
        if doc:
            self.check("a doc was started from the call", True, f"\"{doc[0].title}\" ({doc[0].status})")
            self.check("the doc was drafted", doc[0].status == "ready", doc[0].error or f"v{doc[0].version}",
                       graded=not tiny)
        else:
            self.check("a doc was started from the call", False, "no artifact")
        # recap (in the call) + the API
        rec = [i for i in its if "recap" in i.question.lower()]
        self.check("recap shared in the call", bool(rec and rec[0].answer.startswith("Recap so far")),
                   rec[0].answer[:100] if rec else "no recap")
        # screen
        scr = [i for i in its if "screen" in i.question.lower()]
        if scr:
            vision = self.latency.get("vision_projector_loaded")
            from app.services.session import NO_SCREEN, NO_SCREEN_PICTURE, NO_VISION
            honest = scr[0].answer in (NO_VISION, NO_SCREEN, NO_SCREEN_PICTURE) or \
                any(s.source == "screen" for s in db.segments(mid))
            self.check("screen request gets an honest answer", honest, scr[0].answer[:140])
            if vision:
                self.check("screen described by the vision model", any(s.source == "screen" for s in db.segments(mid)),
                           scr[0].answer[:140], graded=not tiny)
        # stop listening
        stopped = [e for e in self.events if e["type"] == "stopped_listening" and e["meeting_id"] == mid]
        self.check("stop listening ends the session", bool(stopped) and m.status == "ended",
                   f"status {m.status}: {m.status_detail}")
        if m.summary:
            title = str(m.summary.get("title") or "")
            self.check("final summary written", bool(title) and title != "Summary unavailable",
                       f"{title}: {str(m.summary.get('overview') or '')[:120]}", graded=not tiny)
        # latencies from the activity log
        acts = db.activity(mid, limit=2000)
        stt = [a.duration_ms for a in acts if a.agent == "transcription" and a.action == "transcribe"]
        if stt:
            self.latency["transcribe_ms"] = {"count": len(stt), "median": int(np.median(stt)), "max": max(stt)}
        llm = [a.duration_ms for a in acts if a.agent in ("answer", "summary") and a.duration_ms]
        if llm:
            self.latency["model_steps_ms"] = {"count": len(llm), "median": int(np.median(llm)), "max": max(llm)}
        self.transcript = [{"speaker": s.speaker, "text": s.text, "offset_s": round(s.offset_s, 2)} for s in segs]
        self.answers = [{"question": i.question, "answer": i.answer, "latency_ms": i.latency_ms} for i in its]

    def result(self) -> dict[str, Any]:
        return {"path": self.path, "checks": self.checks, "latency": self.latency,
                "transcript": getattr(self, "transcript", []), "answers": getattr(self, "answers", [])}


class LocalRun(Run):
    """The desktop app's local listening: tagged mic/system frames through the stream WebSocket."""

    async def go(self) -> None:
        import websockets
        lines = self.conv["lines"]
        tracks = [(ln, self.voices.synth(ln["speaker"], ln["text"])) for ln in lines]
        svc = self.engine.services([ln["text"] for ln in lines])
        await self.start_server(svc)
        try:
            await self.warm_model()
            mgr = self.app.state.manager
            meeting = await mgr.start(url="", platform="other", mode="local", title=self.conv["title"],
                                      response_policy="auto", chat_replies=True, voice_replies=False)
            mid = meeting["id"]
            mixed: list[np.ndarray] = []
            ws_url = self.base.replace("http", "ws") + f"/api/extension/sessions/{mid}/stream"
            async with websockets.connect(ws_url, max_size=None) as ws:
                await ws.send(json.dumps({"type": "audio_format", "tagged": True}))
                reader = asyncio.create_task(self._drain(ws))
                gap = np.zeros(int(SR * 1.2), dtype=np.float32)
                spoken = []
                for ln, audio in tracks:
                    clip = np.concatenate([audio, gap])
                    mixed.append(clip)
                    tag = b"m" if ln.get("source") == "mic" else b"s"
                    other = b"s" if tag == b"m" else b"m"
                    n_answers = len(svc.db.interactions(mid))
                    step = SR // 5
                    pcm = (np.clip(clip, -1, 1) * 32767).astype("<i2").tobytes()
                    silence = bytes(step * 2)
                    t_said = None
                    for i in range(0, len(pcm), step * 2):  # both sources, 200 ms frames, about 4x real time
                        await ws.send(tag + pcm[i:i + step * 2])
                        await ws.send(other + silence)
                        if t_said is None and i + step * 2 >= audio.size * 2:
                            t_said = time.monotonic()  # the end of the spoken words was sent
                        await asyncio.sleep(0.05)
                    spoken.append(ln)
                    t_said = t_said or time.monotonic()
                    await self.wait_line(ln, mid, t_said, n_answers)
                    if ln.get("wait") == "ended":
                        break
                reader.cancel()
            (self.engine.work / "conversation-local.wav").write_bytes(wav_bytes(np.concatenate(mixed)))
            await wait_for(lambda: (x := svc.db.get_meeting(mid)) and x.status in ("ended", "failed"), 300)
            expected = ["You" if ln.get("source") == "mic" else "Others" for ln in spoken]
            self.grade(mid, spoken, expected)
        finally:
            await self.stop_server()

    async def _drain(self, ws) -> None:  # noqa: ANN001
        try:
            async for raw in ws:
                ev = json.loads(raw)
                if ev.get("type") == "capture_screen":
                    pass  # the local path sends no picture on purpose
        except Exception:  # noqa: BLE001
            return


class BotRun(Run):
    """The real meeting bot (headless Chromium) in the bundled mock Google Meet room."""

    async def go(self) -> None:
        lines = self.conv["lines"]
        tracks = [(ln, self.voices.synth(ln["speaker"], ln["text"])) for ln in lines]
        svc = self.engine.services([ln["text"] for ln in lines])
        self.room_chat: list[dict[str, Any]] = []
        if not svc.settings.browser_executable:
            import app.meetings.browser as browser
            find = getattr(browser, "find_system_browser", None)
            svc.settings.browser_executable = (find() if find else "") or shutil.which("chromium") or ""
        await self.start_server(svc)
        try:
            await self.warm_model()
            people = ",".join(self.conv["participants"])
            url = f"{self.base}/mock/meet/harness-{int(time.time())}?people={people}&admit_ms=300"
            mgr = self.app.state.manager
            t0 = time.monotonic()
            meeting = await mgr.start(url=url, platform="mock_meet", title=self.conv["title"], response_policy="auto",
                                      chat_replies=True, voice_replies=False)
            mid = meeting["id"]
            ok = await wait_for(lambda: (x := svc.db.get_meeting(mid)) and x.status in ("in_meeting", "failed", "ended")
                                and x, 120)
            if not ok or ok.status != "in_meeting":
                self.check("bot joined the mock meeting", False, ok.status_detail if ok else "timeout")
                return
            self.latency["bot_join_s"] = round(time.monotonic() - t0, 2)
            self.engine.report["components"]["meeting_bot"] = {
                "real": True, "how": f"headless Chromium ({svc.settings.browser_executable or 'Playwright default'}) "
                                     "in the bundled mock Google Meet room"}
            self.check("bot joined the mock meeting", True, f"{self.latency['bot_join_s']} s")
            session = mgr.sessions[mid]
            page = session.bot.page
            mixed, spoken = [], []
            for ln, audio in tracks:
                if ln.get("share_screen"):
                    await page.evaluate("p => window.mock.share(true, p)", ln["speaker"])
                    await asyncio.sleep(1.0)
                n_answers = len(svc.db.interactions(mid))
                await page.evaluate("n => window.mock.setSpeaker(n)", ln["speaker"])
                await asyncio.sleep(0.6)  # the bot polls the tiles
                b64 = base64.b64encode(wav_bytes(audio)).decode()
                await page.evaluate("b => window.mock.say(b)", b64)
                t_said = time.monotonic()  # say() resolves when the words finished playing
                await asyncio.sleep(0.4)
                await page.evaluate("() => window.mock.setSpeaker(null)")
                mixed.append(np.concatenate([audio, np.zeros(int(SR * 1.2), dtype=np.float32)]))
                spoken.append(ln)
                await asyncio.sleep(1.2)
                if ln.get("wait") == "ended":
                    self.room_chat = list(await page.evaluate("() => window.mock.stats().chats") or [])
                await self.wait_line(ln, mid, t_said, n_answers)
                if ln.get("wait") == "ended":
                    break
            (self.engine.work / "conversation-bot.wav").write_bytes(wav_bytes(np.concatenate(mixed)))
            await wait_for(lambda: (x := svc.db.get_meeting(mid)) and x.status in ("ended", "failed"), 300)
            self.grade(mid, spoken, [ln["speaker"] for ln in spoken])
            room_chat = self.room_chat
            lumi_lines = [c for c in room_chat if c.get("sender", "").lower().startswith("lumi")
                          or c.get("sender") == "You"]
            self.check("answers were posted in the meeting chat", len(lumi_lines) >= 2,
                       f"{len(lumi_lines)} message(s) from Lumi in the room's chat")
        finally:
            await self.stop_server()


# ============================================================================ main
async def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--paths", default="local,bot", help="local, bot or both (comma-separated)")
    p.add_argument("--llama-server", default="", help="llama-server binary (default: like the desktop app)")
    p.add_argument("--model", default="", help="chat GGUF")
    p.add_argument("--mmproj", default="", help="vision projector GGUF for --model")
    p.add_argument("--download", default="", choices=["", "standard", "light"],
                   help="download the profile's models with the app's setup manager")
    p.add_argument("--vocab", default="", help="ggml-vocab-*.gguf to build a tiny random-weight model")
    p.add_argument("--whisper", default="", help="faster-whisper model folder (or name)")
    p.add_argument("--piper", default="", help="Piper binary (for the conversation audio)")
    p.add_argument("--piper-voice", default="", help="Piper voice .onnx")
    p.add_argument("--browser", default="", help="Chromium/Chrome for the bot path")
    p.add_argument("--vad", default="silero", choices=["silero", "energy"])
    p.add_argument("--ctx", type=int, default=8192)
    p.add_argument("--max-wer", type=float, default=0.25)
    p.add_argument("--answer-timeout", type=float, default=240.0)
    p.add_argument("--conversation", default=str(Path(__file__).with_name("conversation.json")))
    p.add_argument("--work", default="", help="working folder (default: a new temp folder)")
    p.add_argument("--out", default="", help="report path (default: <work>/report.json)")
    a = p.parse_args()
    work = Path(a.work or tempfile.mkdtemp(prefix="lumi-real-"))
    work.mkdir(parents=True, exist_ok=True)
    if a.vad == "silero":
        from app.speech.vad import silero_available
        if not silero_available():
            a.vad = "energy"
    conv = json.loads(Path(a.conversation).read_text())
    engine = Engine(a, work)
    await engine.prepare()
    voices = Voices(a.piper, a.piper_voice)
    engine.report["components"]["conversation_audio"] = {"real": True, "engine": voices.engine}
    engine.report["components"]["voice_activity_detection"] = {"real": True, "engine": a.vad}
    engine.report["components"]["engine_pipeline"] = {
        "real": True, "how": "the app's own services, session, stream WebSocket and REST API (uvicorn)"}
    report: dict[str, Any] = {"started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "host": platform.platform(),
                              "cpu_count": os.cpu_count(), "runs": []}
    t0 = time.perf_counter()
    for path in [x.strip() for x in a.paths.split(",") if x.strip()]:
        log(f"== {path} path ==")
        run = (LocalRun if path == "local" else BotRun)(engine, conv, voices, path)
        try:
            await run.go()
        except Exception as e:  # noqa: BLE001
            run.check("run completed", False, f"{type(e).__name__}: {e}")
        report["runs"].append(run.result())
    report["duration_s"] = round(time.perf_counter() - t0, 1)
    report.update(engine.report)
    statuses = [c["status"] for r in report["runs"] for c in r["checks"]]
    report["summary"] = {s: statuses.count(s) for s in ("pass", "fail", "not graded", "skipped")}
    report["what_ran_for_real"] = [k for k, v in engine.report["components"].items()
                                   if isinstance(v, dict) and v.get("real")]
    out = Path(a.out or work / "report.json")
    out.write_text(json.dumps(report, indent=2, default=str))
    log(f"summary: {report['summary']}; real: {report['what_ran_for_real']}")
    log(f"report: {out}")
    return 1 if report["summary"]["fail"] else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))

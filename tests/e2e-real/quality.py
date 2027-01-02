#!/usr/bin/env python3
"""Lumi quality check: grades answers, notes and speech recognition with the real local models.

One command on a laptop with internet (the models download once, like the desktop app's first setup):

    .venv/bin/python tests/e2e-real/quality.py --download light
    .venv/bin/python tests/e2e-real/quality.py --download standard --whisper small,large-v3-turbo \\
        --speech fleurs-hi,own:~/lumi-clips

What it grades (cases in ``tests/e2e-real/quality_cases``):

* **answers**: 20 questions asked in 4 meetings (Indian English, Hinglish in Latin letters, Hindi in
  Devanagari, English) and a few general ones. Each answer must contain the facts, invent nothing the
  meeting didn't say, use the asker's language and script (Hinglish -> Latin-letter Hinglish, Hindi ->
  Devanagari) and stay short. No web search: this measures the local model alone. Latency per answer.
* **notes**: the same 4 meetings' minutes and live action items: decisions and action items found (with
  the right owner), nothing invented, notes in English for the Hinglish and Hindi meetings.
* **speech** (needs ``--speech``): word and character error rates of faster-whisper on
  - ``fleurs-hi``: Google's FLEURS Hindi test set (read speech; downloaded from Hugging Face),
  - ``own:DIR``: your own recordings. Read the 24 sentences in ``quality_cases/read-aloud.tsv`` (Indian
    English, Hinglish and Hindi) and save each as ``<id>.<wav|m4a|mp3|ogg|webm>`` in DIR, for example
    ``en-01.m4a`` from a phone's voice recorder. Any other ``name.wav`` + ``name.txt`` pair works too.
  Each clip is transcribed in each ``--speech-modes`` setting ("auto" = Whisper's own detection,
  "hi-en" = Lumi's Hindi + English mode, or the clip's own setting), so the report shows what the mode
  changes, including how often Hindi came out in Urdu script.

Language model, one of:
  ``--download light|standard``  the app's own setup manager fetches the profile's model (needs
                                 llama-server: apps/desktop/scripts/fetch-llama-server.sh)
  ``--model X.gguf``             a GGUF you have (same llama-server)
  ``--llm-url URL --llm-model M``an OpenAI-compatible server you already run (llama-server, Ollama's /v1)
  ``--stand-in``                 the engine's scripted stand-in model: checks this script, grades nothing

Writes ``report.json`` and ``report.md`` to ``--work`` (printed at the end). Exit code 0 when the
answer pass rate, the notes score and, when measured, the word error rate meet the ``--min-*`` /
``--max-wer`` thresholds.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import json
import os
import re
import statistics
import sys
import tarfile
import tempfile
import time
import unicodedata
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
API = ROOT / "services" / "api"
CASES = HERE / "quality_cases"
sys.path.insert(0, str(API))
sys.path.insert(0, str(HERE))

from app.agent.agent import MeetingAgent  # noqa: E402
from app.speech.languages import hinglish_score, notes_language, romanize, script_of  # noqa: E402

SR = 16000
AUDIO_SUFFIXES = (".wav", ".m4a", ".mp3", ".ogg", ".webm", ".flac", ".aac")


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


# ============================================================================ grading helpers
def _pattern(option: str) -> str:
    """Numbers match whole ("14" not in "140"); Latin words match from a word start, so "feb" finds
    "February" and "no" finds "not" but not "enough"; other scripts and symbols match anywhere."""
    o = re.escape(_plain(option))
    if re.fullmatch(r"[0-9][0-9,.]*", option):
        return rf"(?<![0-9]){o}(?![0-9])"
    if re.match(r"[a-z]", option.lower()):
        return rf"(?<![a-z0-9]){o}"
    return o


def _plain(text: str) -> str:
    return unicodedata.normalize("NFC", text).lower().replace("\u2019", "'").replace("\u2018", "'")


def has_any(text: str, options: list[str]) -> bool:
    t = _plain(text)
    return any(re.search(_pattern(o), t) for o in options)


def groups_found(text: str, groups: list[list[str]]) -> tuple[int, list[list[str]]]:
    missing = [g for g in groups if not has_any(text, g)]
    return len(groups) - len(missing), missing


def sentences(text: str) -> int:
    parts = [p for p in re.split(r"(?<=[.!?।])\s+", text.strip()) if re.search(r"\w", p)]
    return len(parts)


def _norm_words(text: str) -> list[str]:
    t = unicodedata.normalize("NFC", text).lower()
    t = "".join(" " if unicodedata.category(c).startswith("P") or c in "।॥|" else c for c in t)
    return t.split()


def edit_distance(ref: list[Any], hyp: list[Any]) -> int:
    prev = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        cur = [i] + [0] * len(hyp)
        for j, h in enumerate(hyp, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r != h))
        prev = cur
    return prev[-1]


def wer(ref: str, hyp: str) -> float:
    r, h = _norm_words(ref), _norm_words(hyp)
    return edit_distance(r, h) / max(1, len(r))


def cer(ref: str, hyp: str) -> float:
    r, h = list("".join(_norm_words(ref))), list("".join(_norm_words(hyp)))
    return edit_distance(r, h) / max(1, len(r))


def roman_cer(ref: str, hyp: str) -> float:
    """Character error rate after writing both in rough Latin letters, with vowels dropped: fair to a
    Hinglish reference in Latin letters and a transcript in Devanagari (or the other way round)."""
    def skel(s: str) -> str:
        return re.sub(r"[aeiou]", "", " ".join(_norm_words(romanize(unicodedata.normalize("NFC", s))))).replace("w", "v")
    r, h = list(skel(ref).replace(" ", "")), list(skel(hyp).replace(" ", ""))
    return edit_distance(r, h) / max(1, len(r))


def pct(x: float | None) -> str:
    return "n/a" if x is None else f"{100 * x:.0f}%"


def mean(xs: list[float]) -> float | None:
    return statistics.fmean(xs) if xs else None


def pctile(xs: list[float], q: float) -> float | None:
    if not xs:
        return None
    s = sorted(xs)
    return s[min(len(s) - 1, int(round(q * (len(s) - 1))))]


# ============================================================================ cases
def load_meetings() -> dict[str, dict[str, Any]]:
    data = json.loads((CASES / "meetings.json").read_text(encoding="utf-8"))
    return {m["id"]: m for m in data["meetings"]}


def load_answers() -> list[dict[str, Any]]:
    return json.loads((CASES / "answers.json").read_text(encoding="utf-8"))["cases"]


def load_read_aloud() -> dict[str, dict[str, str]]:
    with (CASES / "read-aloud.tsv").open(encoding="utf-8") as f:
        return {row["id"]: row for row in csv.DictReader(f, delimiter="\t")}


def agent_for(llm, meeting: dict[str, Any] | None) -> MeetingAgent:  # noqa: ANN001
    agent = MeetingAgent(llm, None, None, name="Lumi")  # no web search: the local model alone
    for speaker, text in (meeting or {}).get("lines", []):
        agent.memory.add(speaker, text)
    return agent


# ============================================================================ answers
OPINION_ASKED = re.compile(r"\b(think|should|opinion|suggest|recommend|good idea|better)\b|\bsochte|\bkya lagta", re.I)


def grade_answer(case: dict[str, Any], text: str) -> dict[str, Any]:
    found, missing = groups_found(text, case.get("must", []))
    invented = [w for w in case.get("none_of", []) if has_any(text, [w])]
    checks = {"facts": not missing, "nothing_invented": not invented}
    main = re.split(r"\bMy take\s*:", text, maxsplit=1)[0].strip() or text  # the answer without commentary
    if case.get("script"):
        checks["script"] = script_of(main) == case["script"]
    if case.get("hinglish"):
        checks["hinglish"] = script_of(main) == "Latin" and (hinglish_score(main) >= 0.1 or len(main.split()) <= 6)
    checks["short"] = sentences(text) <= int(case.get("max_sentences", 4))
    # reported, not part of "passed": commentary nobody asked for slows a live answer down
    commentary = "my take" in text.lower() and not OPINION_ASKED.search(case["question"])
    return {"passed": all(checks.values()), "checks": checks, "missing": missing, "invented": invented,
            "unasked_commentary": commentary}


async def run_answers(llm, report: dict[str, Any]) -> None:  # noqa: ANN001
    meetings = load_meetings()
    rows, latencies = [], []
    for i, case in enumerate(load_answers(), 1):
        meeting = meetings.get(case.get("meeting") or "")
        agent = agent_for(llm, meeting)
        t0 = time.perf_counter()
        ans = await agent.answer(case["question"], asker=case.get("asker", "a participant"), language="")
        dt = time.perf_counter() - t0
        latencies.append(dt)
        g = grade_answer(case, ans.text)
        rows.append({"question": case["question"], "meeting": case.get("meeting") or "", "answer": ans.text,
                     "seconds": round(dt, 2), **g})
        log(f"answer {i:2d}: {'PASS' if g['passed'] else 'FAIL'} {dt:5.1f}s  {case['question'][:50]!r} -> "
            f"{ans.text[:90]!r}")
    n = len(rows)

    def rate(key: str) -> float | None:
        vals = [r["checks"][key] for r in rows if key in r["checks"]]
        return sum(vals) / len(vals) if vals else None
    report["answers"] = {
        "cases": rows, "passed": sum(r["passed"] for r in rows), "total": n,
        "pass_rate": sum(r["passed"] for r in rows) / max(1, n),
        "facts": rate("facts"), "nothing_invented": rate("nothing_invented"), "right_script": rate("script"),
        "hinglish_replies": rate("hinglish"), "short": rate("short"),
        "unasked_commentary": sum(r["unasked_commentary"] for r in rows) / max(1, n),
        "latency_s": {"p50": pctile(latencies, 0.5), "p95": pctile(latencies, 0.95), "max": max(latencies or [0])},
    }


# ============================================================================ notes
def grade_notes(meeting: dict[str, Any], minutes: dict[str, Any], live: list[dict[str, Any]]) -> dict[str, Any]:
    exp = meeting["expect"]
    items = [{"owner": str(i.get("owner", "")), "text": str(i.get("task") or i.get("text") or "")}
             for i in (minutes.get("action_items") or []) + (live or []) if isinstance(i, dict)]
    decisions_text = " ".join([minutes.get("overview", ""), *minutes.get("decisions", []), *minutes.get("key_points", [])])
    all_text = json.dumps(minutes, ensure_ascii=False) + " " + json.dumps(live, ensure_ascii=False)
    d_found, d_missing = groups_found(decisions_text, exp.get("decisions", []))
    a_found, a_owner_ok, a_missing = 0, 0, []
    for want in exp.get("action_items", []):
        task_hits = [it for it in items if has_any(it["text"], want["task"])]
        if task_hits:
            a_found += 1
            if any(has_any(it["owner"] + " " + it["text"], want["owner"]) for it in task_hits):
                a_owner_ok += 1
        else:
            a_missing.append(want["task"])
    any_found, any_missing = groups_found(all_text, exp.get("anywhere", []))
    invented = [t for t in meeting.get("traps", []) if has_any(all_text, [t])]
    structured = bool(minutes.get("key_points") or minutes.get("decisions") or minutes.get("action_items"))
    readable = " ".join([minutes.get("overview", ""), *minutes.get("key_points", [])])
    script_ok = script_of(readable) == meeting["notes_script"] if meeting.get("notes_script") and readable else None
    n_dec, n_act, n_any = len(exp.get("decisions", [])), len(exp.get("action_items", [])), len(exp.get("anywhere", []))
    score = (d_found + a_found + a_owner_ok + any_found) / max(1, n_dec + 2 * n_act + n_any)
    return {"score": score, "decisions": f"{d_found}/{n_dec}", "action_items": f"{a_found}/{n_act}",
            "owners_right": f"{a_owner_ok}/{n_act}", "other_points": f"{any_found}/{n_any}",
            "missing": {"decisions": d_missing, "action_items": a_missing, "other": any_missing},
            "invented": invented, "structured": structured, "notes_in_expected_script": script_ok,
            "decision_recall": d_found / max(1, n_dec), "action_recall": a_found / max(1, n_act),
            "owner_accuracy": a_owner_ok / max(1, n_act)}


class Recorder:
    """Passes calls to the model and keeps the raw replies, so a report can show what the model wrote."""

    def __init__(self, llm):  # noqa: ANN001
        self.llm = llm
        self.raw: list[tuple[str, str]] = []

    def __getattr__(self, name: str):  # noqa: ANN204
        return getattr(self.llm, name)

    async def chat(self, messages, **kw):  # noqa: ANN001,ANN003,ANN201
        out = await self.llm.chat(messages, **kw)
        task = (messages[0]["content"].split("\n", 1)[0] if messages else "").replace("### task: ", "")
        self.raw.append((task, out))
        return out


async def run_notes(llm, report: dict[str, Any]) -> None:  # noqa: ANN001
    rows = []
    for m in load_meetings().values():
        rec = Recorder(llm)
        agent = agent_for(rec, m)
        transcript = "\n".join(f"{s}: {t}" for s, t in m["lines"])
        t0 = time.perf_counter()
        minutes = await agent.summarize_meeting(transcript, notes_language(m.get("language", "")))
        t_min = time.perf_counter() - t0
        live = await agent.extract_action_items([])
        g = grade_notes(m, minutes, [i for i in live if isinstance(i, dict)])
        raw_minutes = next((out for task, out in rec.raw if task == "summary"), "")
        rows.append({"meeting": m["id"], "title": m["title"], "minutes": minutes, "live_action_items": live,
                     "raw_minutes": raw_minutes, "minutes_seconds": round(t_min, 1), **g})
        log(f"notes {m['id']:26s} score {pct(g['score'])}  decisions {g['decisions']}  actions {g['action_items']} "
            f"(owners {g['owners_right']})  invented {g['invented'] or 'nothing'}")
    report["notes"] = {
        "meetings": rows,
        "score": mean([r["score"] for r in rows]),
        "decision_recall": mean([r["decision_recall"] for r in rows]),
        "action_recall": mean([r["action_recall"] for r in rows]),
        "owner_accuracy": mean([r["owner_accuracy"] for r in rows]),
        "meetings_with_invented_facts": sum(bool(r["invented"]) for r in rows),
        "structured": sum(r["structured"] for r in rows),
        "english_notes_for_indian_meetings": mean([1.0 if r["notes_in_expected_script"] else 0.0 for r in rows
                                                   if r["notes_in_expected_script"] is not None]),
    }


# ============================================================================ speech
def load_audio(path: Path):  # noqa: ANN201
    """16 kHz mono float32. WAV is read directly; other formats (phone recordings) through PyAV."""
    if path.suffix.lower() == ".wav":
        import wave

        from app.speech.audio import read_wav_bytes, resample
        try:
            audio, rate = read_wav_bytes(path.read_bytes())
            return resample(audio, rate, SR)
        except (ValueError, wave.Error):
            pass  # not 16-bit PCM: PyAV below
    from faster_whisper import decode_audio
    try:
        return decode_audio(str(path), sampling_rate=SR)
    except TypeError:  # newer PyAV dropped an argument faster-whisper passes: decode it here
        import av
        import numpy as np
        resampler = av.AudioResampler(format="s16", layout="mono", rate=SR)
        chunks = []
        with av.open(str(path)) as container:
            for frame in container.decode(audio=0):
                for out in resampler.resample(frame):
                    chunks.append(out.to_ndarray().reshape(-1))
        return (np.concatenate(chunks).astype(np.float32) / 32768.0) if chunks else np.zeros(0, np.float32)


def own_clips(folder: Path) -> list[dict[str, Any]]:
    folder = folder.expanduser()
    if not folder.is_dir():
        raise SystemExit(f"--speech own:{folder}: no such folder")
    read = load_read_aloud()
    clips = []
    for p in sorted(folder.iterdir()):
        if p.suffix.lower() not in AUDIO_SUFFIXES:
            continue
        row = read.get(p.stem)
        txt = p.with_suffix(".txt")
        if row:
            clips.append({"id": p.stem, "path": p, "text": row["text"], "setting": row["language"]})
        elif txt.is_file():
            clips.append({"id": p.stem, "path": p, "text": txt.read_text(encoding="utf-8").strip(),
                          "setting": "hi" if script_of(txt.read_text(encoding="utf-8")) == "Devanagari" else ""})
    if not clips:
        raise SystemExit(f"--speech own:{folder}: no clips named like the ids in read-aloud.tsv (en-01.m4a ...) "
                         "or name.wav + name.txt pairs")
    return clips


def fleurs_clips(lang: str, limit: int, work: Path) -> list[dict[str, Any]]:
    """FLEURS test clips for ``hi_in`` (Hindi) from Hugging Face (google/fleurs, CC BY 4.0)."""
    try:
        from huggingface_hub import hf_hub_download
    except ImportError as e:
        raise SystemExit("huggingface_hub is needed for fleurs (pip install huggingface_hub)") from e
    cache = work / "fleurs"
    tsv = Path(hf_hub_download("google/fleurs", f"data/{lang}/test.tsv", repo_type="dataset", cache_dir=cache))
    tar = Path(hf_hub_download("google/fleurs", f"data/{lang}/audio/test.tar.gz", repo_type="dataset", cache_dir=cache))
    refs: dict[str, str] = {}
    for line in tsv.read_text(encoding="utf-8").splitlines():
        cols = line.split("\t")
        wav = next((c for c in cols if c.endswith(".wav")), None)
        if wav and len(cols) > 2:
            refs.setdefault(wav, cols[cols.index(wav) + 1])  # the raw transcription follows the file name
    clips = []
    out = work / "fleurs-audio"
    out.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar) as tf:
        for member in tf:
            name = Path(member.name).name
            if not member.isfile() or name not in refs:
                continue
            dest = out / name
            if not dest.exists():
                f = tf.extractfile(member)
                if f is None:
                    continue
                dest.write_bytes(f.read())
            clips.append({"id": name, "path": dest, "text": refs[name], "setting": "hi"})
            if len(clips) >= limit:
                break
    if not clips:
        raise SystemExit(f"fleurs {lang}: the download had no clips that match its transcript list")
    return clips


async def run_speech(args: argparse.Namespace, report: dict[str, Any], work: Path) -> None:
    from app.speech.stt import FasterWhisperSTT
    sets: list[tuple[str, list[dict[str, Any]]]] = []
    for spec in [s.strip() for s in args.speech.split(",") if s.strip()]:
        if spec.startswith("own:"):
            sets.append(("own", own_clips(Path(spec[4:]))))
        elif spec == "fleurs-hi":
            log("downloading FLEURS Hindi test clips (about 200 MB the first time)")
            sets.append(("fleurs-hi", fleurs_clips("hi_in", args.speech_limit, work)))
        else:
            raise SystemExit(f"unknown --speech set {spec!r} (own:DIR or fleurs-hi)")
    results = []
    for model_name in [m.strip() for m in args.whisper.split(",") if m.strip()]:
        stt = FasterWhisperSTT(model_name, device=args.whisper_device, compute_type="int8", beam_size=args.beam)
        log(f"loading speech model {model_name}")
        t0 = time.perf_counter()
        await stt.warmup()
        load_s = time.perf_counter() - t0
        for set_name, clips in sets:
            audio = {c["id"]: load_audio(c["path"]) for c in clips}
            for mode in [m.strip() for m in args.speech_modes.split(",") if m.strip()]:
                rows = []
                for c in clips:
                    setting = c["setting"] if mode == "clip" else ("" if mode == "auto" else mode)
                    a = audio[c["id"]]
                    t0 = time.perf_counter()
                    tr = await stt.transcribe(a, language=setting or None)
                    dt = time.perf_counter() - t0
                    ref_script = script_of(c["text"])
                    rows.append({"id": c["id"], "reference": c["text"], "transcript": tr.text, "language": tr.language,
                                 "wer": wer(c["text"], tr.text), "cer": cer(c["text"], tr.text),
                                 "roman_cer": roman_cer(c["text"], tr.text),
                                 "script_right": script_of(tr.text) in ("", ref_script),
                                 "urdu_script": script_of(tr.text) == "Arabic" and ref_script != "Arabic",
                                 "rtf": dt / max(0.1, len(a) / SR)})
                summary = {
                    "model": model_name, "set": set_name, "mode": mode, "clips": len(rows),
                    "wer": mean([r["wer"] for r in rows]), "cer": mean([r["cer"] for r in rows]),
                    "roman_cer": mean([r["roman_cer"] for r in rows]),
                    "script_right": mean([1.0 if r["script_right"] else 0.0 for r in rows]),
                    "urdu_script": mean([1.0 if r["urdu_script"] else 0.0 for r in rows]),
                    "real_time_factor": mean([r["rtf"] for r in rows]), "model_load_s": round(load_s, 1),
                }
                by_setting: dict[str, list[float]] = {}
                for c, r in zip(clips, rows):
                    by_setting.setdefault(c["setting"] or "?", []).append(r["wer"])
                summary["wer_by_clip_language"] = {k: mean(v) for k, v in by_setting.items()}
                results.append({**summary, "rows": rows})
                log(f"speech {model_name:16s} {set_name:10s} mode {mode:6s}: WER {pct(summary['wer'])} CER "
                    f"{pct(summary['cer'])} romanized CER {pct(summary['roman_cer'])} Urdu script "
                    f"{pct(summary['urdu_script'])}, {summary['real_time_factor']:.2f} s per s of audio")
    report["speech"] = results


# ============================================================================ models
async def build_llm(args: argparse.Namespace, work: Path, report: dict[str, Any]):  # noqa: ANN201
    """(llm, closer). The stand-in, a server the user runs, or llama-server with the app's own models."""
    if args.stand_in:
        from app.llm.fake import FakeLLM
        report["components"]["language_model"] = {"real": False, "how": "stand-in (scripted); nothing is graded"}
        return FakeLLM(), None
    if args.llm_url:
        from app.llm.openai_compat import OpenAICompatLLM
        report["components"]["language_model"] = {"real": True, "how": f"OpenAI-compatible server {args.llm_url}",
                                                  "model": args.llm_model}
        return OpenAICompatLLM(args.llm_url.rstrip("/"), args.llm_model or "local", timeout=600), None
    from harness import Engine  # the real-model harness: finds llama-server, downloads like the app
    ns = argparse.Namespace(llama_server=args.llama_server, model=args.model, mmproj=args.mmproj,
                            download=args.download, vocab="", whisper="", piper="", piper_voice="", browser="",
                            vad="energy", ctx=args.ctx)
    if not (args.model or args.download):
        raise SystemExit("Pass --download light|standard, --model X.gguf, --llm-url URL or --stand-in")
    eng = Engine(ns, work)
    await eng.prepare()
    if getattr(eng, "tiny", False):
        raise SystemExit("The model download did not finish; see the notes above")
    report["components"].update(eng.report["components"])
    report["notes_from_setup"] = eng.report["notes"]
    from app.services.container import build_services
    svc = build_services(eng.settings)
    log("starting the language model (the first start can take a minute)")
    t0 = time.perf_counter()
    await svc.local_runtime.chat.ensure()
    report["components"]["language_model"]["start_s"] = round(time.perf_counter() - t0, 1)
    return svc.llm, svc.local_runtime.chat.stop


# ============================================================================ report
def markdown(report: dict[str, Any]) -> str:
    out = [f"# Lumi quality report ({report['started']})", ""]
    lm = report["components"].get("language_model", {})
    out += [f"- Language model: {lm.get('file') or lm.get('model') or ''} ({lm.get('how', '')})",
            f"- Machine: {report['machine']}", ""]
    if "answers" in report:
        a = report["answers"]
        lat = a["latency_s"]
        out += ["## Answers", "",
                f"- Passed: **{a['passed']}/{a['total']}** ({pct(a['pass_rate'])})",
                f"- Right facts {pct(a['facts'])}, nothing invented {pct(a['nothing_invented'])}, right script "
                f"{pct(a['right_script'])}, Hinglish replies to Hinglish {pct(a['hinglish_replies'])}, short {pct(a['short'])}",
                f"- Answers with a \"My take\" nobody asked for: {pct(a['unasked_commentary'])}",
                f"- Time per answer: median {lat['p50'] or 0:.1f} s, 95th percentile {lat['p95'] or 0:.1f} s", "",
                "| | Question | Answer |", "|---|---|---|"]
        for r in a["cases"]:
            ans = r["answer"].replace("\n", " ").replace("|", "/")[:160]
            out.append(f"| {'pass' if r['passed'] else 'FAIL'} | {r['question']} | {ans} |")
        out.append("")
    if "notes" in report:
        n = report["notes"]
        out += ["## Notes and action items", "",
                f"- Score **{pct(n['score'])}**: decisions found {pct(n['decision_recall'])}, action items found "
                f"{pct(n['action_recall'])}, right owner {pct(n['owner_accuracy'])}",
                f"- Meetings where the notes invented something: {n['meetings_with_invented_facts']} of {len(n['meetings'])}",
                f"- English notes for the Hinglish and Hindi meetings: {pct(n['english_notes_for_indian_meetings'])}", "",
                "| Meeting | Score | Decisions | Action items | Owners | Invented |", "|---|---|---|---|---|---|"]
        for r in n["meetings"]:
            out.append(f"| {r['title']} | {pct(r['score'])} | {r['decisions']} | {r['action_items']} | "
                       f"{r['owners_right']} | {', '.join(r['invented']) or 'nothing'} |")
        out.append("")
        for r in n["meetings"]:  # what the model wrote, where it missed something
            if r["score"] < 1.0 or r["invented"] or r["notes_in_expected_script"] is False:
                mins = r["minutes"]
                out += [f"**{r['title']}**: missing {json.dumps(r['missing'], ensure_ascii=False)}",
                        f"- Overview: {str(mins.get('overview', ''))[:300]}",
                        f"- Decisions: {json.dumps(mins.get('decisions', []), ensure_ascii=False)[:300]}",
                        f"- Key points: {json.dumps(mins.get('key_points', []), ensure_ascii=False)[:300]}",
                        f"- The model's reply ({len(r.get('raw_minutes', ''))} characters): "
                        f"{json.dumps(r.get('raw_minutes', '')[:600], ensure_ascii=False)}", ""]
    if report.get("speech"):
        out += ["## Speech recognition", "", "| Model | Clips | Mode | WER | CER | Romanized CER | Urdu script | Seconds per second of audio |",
                "|---|---|---|---|---|---|---|---|"]
        for s in report["speech"]:
            out.append(f"| {s['model']} | {s['set']} ({s['clips']}) | {s['mode']} | {pct(s['wer'])} | {pct(s['cer'])} | "
                       f"{pct(s['roman_cer'])} | {pct(s['urdu_script'])} | {s['real_time_factor']:.2f} |")
        out.append("")
    out += ["## Result", "", *[f"- {c}" for c in report["verdict"]["checks"]], ""]
    return "\n".join(out)


def verdict(report: dict[str, Any], args: argparse.Namespace) -> dict[str, Any]:
    checks, ok = [], True
    graded = report["components"].get("language_model", {}).get("real", False)

    def check(name: str, value: float | None, good: bool) -> None:
        nonlocal ok
        checks.append(f"{'PASS' if good else 'FAIL'} {name}: {pct(value)}")
        ok = ok and good
    if "answers" in report and graded:
        check(f"answers pass rate >= {pct(args.min_answers)}", report["answers"]["pass_rate"],
              report["answers"]["pass_rate"] >= args.min_answers)
    if "notes" in report and graded:
        s = report["notes"]["score"] or 0.0
        check(f"notes score >= {pct(args.min_notes)}", s, s >= args.min_notes)
    for s in report.get("speech") or []:
        if s["mode"] in ("clip", "hi-en") and s["wer"] is not None:
            check(f"{s['model']} {s['set']} {s['mode']} WER <= {pct(args.max_wer)}", s["wer"], s["wer"] <= args.max_wer)
    if report.get("speech_error"):
        checks.append(f"FAIL speech part: {report['speech_error']}")
        ok = False
    if not graded:
        checks.append("not graded: the stand-in model only checks this script")
    return {"ok": ok, "checks": checks}


async def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--download", default="", choices=["", "standard", "light"], help="fetch the app's model profile")
    p.add_argument("--model", default="", help="chat GGUF")
    p.add_argument("--mmproj", default="", help="vision projector GGUF for --model")
    p.add_argument("--llama-server", default="", help="llama-server binary (default: like the desktop app)")
    p.add_argument("--llm-url", default="", help="OpenAI-compatible server, e.g. http://127.0.0.1:8080/v1")
    p.add_argument("--llm-model", default="", help="model name for --llm-url")
    p.add_argument("--stand-in", action="store_true", help="scripted stand-in model (checks the script only)")
    p.add_argument("--ctx", type=int, default=8192)
    p.add_argument("--parts", default="answers,notes,speech", help="answers, notes, speech (comma-separated)")
    p.add_argument("--speech", default="", help="own:DIR and/or fleurs-hi (comma-separated)")
    p.add_argument("--whisper", default="small", help="faster-whisper model names or folders (comma-separated)")
    p.add_argument("--whisper-device", default="cpu", choices=["cpu", "cuda", "auto"])
    p.add_argument("--beam", type=int, default=1, help="beam size (the app uses 1)")
    p.add_argument("--speech-modes", default="auto,clip",
                   help="auto (Whisper detects), clip (each clip's own setting: en-in, hi-en, hi) or a setting")
    p.add_argument("--speech-limit", type=int, default=60, help="FLEURS clips to use")
    p.add_argument("--min-answers", type=float, default=0.7)
    p.add_argument("--min-notes", type=float, default=0.7)
    p.add_argument("--max-wer", type=float, default=0.35)
    p.add_argument("--work", default="", help="working folder (default: a new temp folder)")
    args = p.parse_args(argv)

    work = Path(args.work).expanduser() if args.work else Path(tempfile.mkdtemp(prefix="lumi-quality-"))
    work.mkdir(parents=True, exist_ok=True)
    import platform
    report: dict[str, Any] = {"started": time.strftime("%Y-%m-%d %H:%M"), "components": {},
                              "machine": f"{platform.system()} {platform.machine()}, {os.cpu_count()} CPUs"}
    parts = {x.strip() for x in args.parts.split(",")}
    closer = None
    try:
        if parts & {"answers", "notes"}:
            llm, closer = await build_llm(args, work, report)
            if "answers" in parts:
                await run_answers(llm, report)
            if "notes" in parts:
                await run_notes(llm, report)
        if "speech" in parts and args.speech:
            try:
                await run_speech(args, report, work)
            except Exception as e:  # noqa: BLE001 - keep the answers and notes already graded
                log(f"speech part failed: {type(e).__name__}: {e}")
                report["speech_error"] = f"{type(e).__name__}: {str(e)[:300]}"
    finally:
        if closer is not None:
            await closer()
    report["verdict"] = verdict(report, args)
    (work / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False, default=str), encoding="utf-8")
    md = markdown(report)
    (work / "report.md").write_text(md, encoding="utf-8")
    print("\n" + md)
    log(f"report: {work / 'report.md'} (details in report.json)")
    return 0 if report["verdict"]["ok"] else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))

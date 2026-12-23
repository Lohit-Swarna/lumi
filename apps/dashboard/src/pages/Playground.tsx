import { FormEvent, useRef, useState } from "react";
import { AudioLines, FileAudio, Languages, Search, Sparkles, Volume2 } from "lucide-react";
import { api, AskResult, LANGUAGES } from "../lib/api";
import { Button, Card, Cited, cx, inputCls, Sources, Toggle } from "../components/ui";

const EXAMPLES = [
  "What is the latest stable version of Python?",
  "Summarize the key ideas of retrieval-augmented generation",
  "What's the population of Bengaluru?",
  "Explain the difference between TCP and UDP in two sentences",
];

function AskPanel() {
  const [q, setQ] = useState("");
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<AskResult | null>(null);
  const [err, setErr] = useState("");
  const audio = useRef<HTMLAudioElement>(null);

  async function submit(e?: FormEvent, text = q) {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setErr(""); setRes(null);
    try { setRes(await api.playAsk(text, force)); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function speak() {
    if (!res) return;
    try {
      const blob = await api.speak(res.spoken || res.answer);
      if (audio.current) { audio.current.src = URL.createObjectURL(blob); audio.current.play(); }
    } catch (x) { setErr((x as Error).message); }
  }

  return (
    <Card className="p-6 lg:col-span-2">
      <div className="mb-1 flex items-center gap-2 font-semibold"><Search className="size-5 text-indigo-600" />Ask the assistant</div>
      <p className="mb-4 text-sm text-zinc-500">The same agent that runs in meetings: it decides whether to search, reads the top pages through SearXNG, and answers with citations.</p>
      <form onSubmit={submit} className="flex gap-2">
        <input className={cx(inputCls, "py-2.5")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask anything…" />
        <Button type="submit" loading={busy} icon={<Sparkles className="size-4" />}>Ask</Button>
      </form>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {EXAMPLES.map((x) => (
          <button key={x} onClick={() => { setQ(x); submit(undefined, x); }} className="rounded-full border border-zinc-200 px-3 py-1 text-xs text-zinc-600 hover:border-indigo-300 hover:text-indigo-700">{x}</button>
        ))}
      </div>
      <div className="mt-3 max-w-xs"><Toggle checked={force} onChange={setForce} label="Always search the web" /></div>
      {err && <p className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      {res && (
        <div className="mt-5 rounded-xl bg-zinc-50 p-4">
          <div className="mb-2 flex items-center gap-2 text-xs text-zinc-500">
            <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-zinc-200">{res.action}</span>
            {res.used_search && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">searched the web</span>}
            <span>{(res.latency_ms / 1000).toFixed(1)}s</span>
            <button onClick={speak} className="ml-auto inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800"><Volume2 className="size-4" />Listen</button>
          </div>
          <p className="text-[15px] leading-relaxed"><Cited text={res.answer} sources={res.sources} /></p>
          <Sources sources={res.sources} />
          {res.error && <p className="mt-2 text-xs text-amber-700">{res.error}</p>}
          <audio ref={audio} className="hidden" />
        </div>
      )}
    </Card>
  );
}

function TranslatePanel() {
  const [text, setText] = useState("");
  const [target, setTarget] = useState("hi");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card className="p-6">
      <div className="mb-4 flex items-center gap-2 font-semibold"><Languages className="size-5 text-indigo-600" />Translate</div>
      <textarea className={cx(inputCls, "min-h-24")} value={text} onChange={(e) => setText(e.target.value)} placeholder="Text to translate" />
      <div className="mt-3 flex gap-2">
        <select className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)}>
          {LANGUAGES.slice(1).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
        </select>
        <Button loading={busy} onClick={async () => { setBusy(true); try { setOut((await api.translate(text, target)).translation); } catch (e) { setOut((e as Error).message); } finally { setBusy(false); } }}>Translate</Button>
      </div>
      {out && <p className="mt-4 rounded-xl bg-zinc-50 p-3 text-sm">{out}</p>}
    </Card>
  );
}

function VoicePanel() {
  const [text, setText] = useState("Hello! I'm your open-source meeting assistant.");
  const [busy, setBusy] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [tBusy, setTBusy] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  return (
    <Card className="p-6">
      <div className="mb-4 flex items-center gap-2 font-semibold"><AudioLines className="size-5 text-indigo-600" />Voice check</div>
      <p className="mb-2 text-sm text-zinc-500">Hear the assistant’s voice (Piper):</p>
      <div className="flex gap-2">
        <input className={inputCls} value={text} onChange={(e) => setText(e.target.value)} />
        <Button variant="outline" loading={busy} icon={<Volume2 className="size-4" />} onClick={async () => {
          setBusy(true);
          try { const b = await api.speak(text); if (audio.current) { audio.current.src = URL.createObjectURL(b); audio.current.play(); } }
          catch (e) { alert((e as Error).message); } finally { setBusy(false); }
        }}>Play</Button>
      </div>
      <audio ref={audio} className="mt-2 w-full" controls />
      <p className="mb-2 mt-5 text-sm text-zinc-500">Transcribe a recording (Whisper):</p>
      <label className={cx("flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-300 px-3 py-4 text-sm text-zinc-600 hover:border-indigo-400", tBusy && "opacity-50")}>
        <FileAudio className="size-4" />{tBusy ? "Transcribing…" : "Choose an audio file"}
        <input type="file" accept="audio/*,video/*" className="hidden" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return; setTBusy(true); setTranscript("");
          try { const r = await api.transcribe(f); setTranscript(`${r.text || "(no speech found)"}  — ${r.language || "?"}, ${r.seconds}s audio in ${(r.latency_ms / 1000).toFixed(1)}s`); }
          catch (x) { setTranscript((x as Error).message); } finally { setTBusy(false); e.target.value = ""; }
        }} />
      </label>
      {transcript && <p className="mt-3 rounded-xl bg-zinc-50 p-3 text-sm">{transcript}</p>}
    </Card>
  );
}

export default function PlaygroundPage() {
  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="mb-1 text-xl font-semibold">Playground</h1>
      <p className="mb-6 text-sm text-zinc-500">Try each part of the assistant on its own, without joining a meeting.</p>
      <div className="grid gap-6 lg:grid-cols-2">
        <AskPanel />
        <TranslatePanel />
        <VoicePanel />
      </div>
    </div>
  );
}

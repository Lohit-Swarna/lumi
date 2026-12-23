import { AudioLines, FileAudio, Languages, Search, Sparkles, Volume2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { AnswerText, CitationLegend, SourceList } from "../components/Answer";
import { Page, PageHeader } from "../components/PageHeader";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardBody, CardHeader } from "../components/ui/card";
import { Input, Textarea } from "../components/ui/input";
import { Select } from "../components/ui/select";
import { SwitchRow } from "../components/ui/switch";
import { toast } from "../components/ui/toast";
import { api } from "../lib/api";
import { LANGUAGES, ms } from "../lib/format";
import type { AskResult } from "../lib/types";
import { cn } from "../lib/utils";

const EXAMPLES = ["What is the latest stable version of Python?", "Explain retrieval-augmented generation in two sentences", "What is the capital of France?"];

function AskPanel() {
  const [q, setQ] = useState("");
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<AskResult | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  async function submit(e?: FormEvent, text = q) {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setRes(null);
    try {
      setRes(await api.playAsk(text, force));
    } catch (x) {
      toast.error("The assistant couldn't answer", x);
    } finally {
      setBusy(false);
    }
  }
  async function listen() {
    if (!res) return;
    try {
      const blob = await api.speak(res.spoken || res.answer.replace(/\s*\[\d+\]/g, ""));
      if (audio.current) {
        audio.current.src = URL.createObjectURL(blob);
        await audio.current.play();
      }
    } catch (x) {
      toast.error("Couldn't play the voice", x);
    }
  }
  return (
    <Card className="lg:col-span-2">
      <CardHeader icon={<Search />} title="Ask the assistant" description="The same agent that runs in meetings: it decides whether to search, reads the top pages and answers with citations." />
      <CardBody>
        <form onSubmit={submit} className="flex gap-2">
          <Input className="flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask anything…" aria-label="Question" />
          <Button type="submit" variant="primary" loading={busy} icon={<Sparkles />}>Ask</Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {EXAMPLES.map((x) => (
            <button key={x} type="button" onClick={() => { setQ(x); void submit(undefined, x); }} className="h-7 rounded-sm border border-line px-2.5 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg">{x}</button>
          ))}
        </div>
        <div className="mt-3 max-w-sm"><SwitchRow label="Always search the web" checked={force} onCheckedChange={setForce} /></div>
        {res && (
          <div className="mt-4 rounded-sm border border-line bg-surface-2/50 p-4">
            <div className="mb-2 flex items-center gap-2 text-[12px] text-muted">
              {res.action && <Badge>{res.action}</Badge>}
              {res.used_search && <Badge tone="blue">Searched the web</Badge>}
              <span className="tabular-nums">{ms(res.latency_ms)}</span>
              <button type="button" onClick={listen} className="ml-auto inline-flex items-center gap-1 text-violet hover:underline"><Volume2 className="size-3.5" />Listen</button>
            </div>
            <AnswerText answer={res.answer} sources={res.sources} active={active} onHover={setActive} />
            {res.sources.length > 0 && <div className="mt-3 border-t border-line pt-2"><SourceList sources={res.sources} active={active} onHover={setActive} /></div>}
            <CitationLegend className="mt-3" />
            {res.error && <p className="mt-2 text-[12px] text-warn">{res.error}</p>}
            <audio ref={audio} className="hidden" />
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function TranslatePanel() {
  const [text, setText] = useState("");
  const [target, setTarget] = useState("hi");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHeader icon={<Languages />} title="Translate" />
      <CardBody>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Text to translate" aria-label="Text to translate" />
        <div className="mt-3 flex gap-2">
          <Select aria-label="Target language" className="flex-1" value={target} onValueChange={setTarget} options={LANGUAGES.slice(1).map(([value, label]) => ({ value, label }))} />
          <Button variant="outline" loading={busy} disabled={!text.trim()} onClick={async () => { setBusy(true); try { setOut((await api.translate(text, target)).translation); } catch (e) { toast.error("Translation failed", e); } finally { setBusy(false); } }}>Translate</Button>
        </div>
        {out && <p className="mt-3 rounded-sm bg-surface-2 p-3 text-[13px]">{out}</p>}
      </CardBody>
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
    <Card>
      <CardHeader icon={<AudioLines />} title="Voice check" description="Hear the voice, or transcribe a recording with Whisper." />
      <CardBody>
        <div className="flex gap-2">
          <Input className="flex-1" value={text} onChange={(e) => setText(e.target.value)} aria-label="Text to speak" />
          <Button variant="outline" loading={busy} icon={<Volume2 />} onClick={async () => {
            setBusy(true);
            try { const b = await api.speak(text); if (audio.current) { audio.current.src = URL.createObjectURL(b); await audio.current.play().catch(() => {}); } }
            catch (e) { toast.error("Couldn't synthesise speech", e); } finally { setBusy(false); }
          }}>Play</Button>
        </div>
        <audio ref={audio} className="mt-3 h-9 w-full" controls />
        <label className={cn("mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-line-strong px-3 py-4 text-[12.5px] text-muted transition-colors hover:border-violet/50 hover:text-fg focus-within:ring-2 focus-within:ring-[var(--mm-ring)]", tBusy && "opacity-60")}>
          <FileAudio className="size-4" />{tBusy ? "Transcribing…" : "Choose an audio file to transcribe"}
          <input type="file" accept="audio/*,video/*" className="sr-only" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setTBusy(true);
            setTranscript("");
            try { const r = await api.transcribe(f); setTranscript(`${r.text || "(no speech found)"} · ${r.language || "?"}, ${r.seconds}s of audio in ${ms(r.latency_ms)}`); }
            catch (x) { toast.error("Transcription failed", x); } finally { setTBusy(false); e.target.value = ""; }
          }} />
        </label>
        {transcript && <p className="mt-3 rounded-sm bg-surface-2 p-3 text-[13px]">{transcript}</p>}
      </CardBody>
    </Card>
  );
}

export default function PlaygroundPage() {
  return (
    <Page>
      <PageHeader title="Playground" description="Try each part of the assistant on its own, without joining a meeting." />
      <div className="grid gap-6 lg:grid-cols-2">
        <AskPanel />
        <TranslatePanel />
        <VoicePanel />
      </div>
    </Page>
  );
}

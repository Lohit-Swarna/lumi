import { ReactNode, useEffect, useState } from "react";
import { AudioLines, Bot, Brain, CheckCircle2, Globe, Loader2, RefreshCw, XCircle } from "lucide-react";
import { api, Health } from "../lib/api";
import { Button, Card } from "../components/ui";

function Row({ icon, name, ok, detail, fix }: { icon: ReactNode; name: string; ok: boolean; detail: string; fix?: string }) {
  return (
    <div className="flex items-start gap-4 px-5 py-4">
      <div className="rounded-xl bg-zinc-100 p-2 text-zinc-600">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 font-medium">{name}
          {ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-rose-600" />}</div>
        <div className="text-sm text-zinc-500">{detail}</div>
        {!ok && fix && <div className="mt-1 rounded-lg bg-amber-50 px-2 py-1 font-mono text-xs text-amber-800">{fix}</div>}
      </div>
    </div>
  );
}

export default function SystemPage() {
  const [h, setH] = useState<Health | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { setBusy(true); try { setH(await api.health()); } finally { setBusy(false); } };
  useEffect(() => { load(); }, []);
  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div><h1 className="text-xl font-semibold">System</h1><p className="text-sm text-zinc-500">Every component runs on your own hardware.</p></div>
        <Button variant="outline" onClick={load} loading={busy} icon={<RefreshCw className="size-4" />}>Refresh</Button>
      </div>
      {!h ? <div className="flex justify-center p-10 text-zinc-400"><Loader2 className="size-6 animate-spin" /></div> : (
        <Card className="divide-y divide-zinc-100">
          <Row icon={<Brain className="size-5" />} name={`Language model · ${h.llm.backend}`} ok={h.llm.ok}
            detail={h.llm.error || `Model ${h.llm.model ?? ""}${h.llm.available_models ? ` · installed: ${h.llm.available_models.join(", ") || "none"}` : ""}`}
            fix={h.llm.error?.includes("pull") ? h.llm.error.split("run: ")[1] : "Start Ollama (docker compose up ollama)"} />
          <Row icon={<Globe className="size-5" />} name="Web search · SearXNG" ok={h.search.ok}
            detail={h.search.error || h.search.url || ""} fix="docker compose up searxng  (and enable the json format in settings.yml)" />
          <Row icon={<AudioLines className="size-5" />} name={`Speech recognition · ${h.stt.backend}`} ok={h.stt.ok}
            detail={h.stt.error || `${h.stt.model ?? ""} ${h.stt.loaded ? "(loaded)" : "(loads on first use)"}`} />
          <Row icon={<AudioLines className="size-5" />} name={`Voice · ${h.tts.backend}`} ok={h.tts.ok}
            detail={h.tts.error || h.tts.voice || ""} fix="Download a Piper voice into ./models/piper (see README)" />
          <Row icon={<Bot className="size-5" />} name="Meeting bots" ok detail={`${h.bots.active} running · limit ${h.bots.limit}`} />
        </Card>
      )}
    </div>
  );
}

import { AudioLines, Bot, Brain, Check, CircleCheck, CircleDashed, CircleX, Copy, Database, Ear, Globe, Layers, Network, RotateCw, Volume2, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorState } from "../components/ErrorState";
import { Page, PageHeader } from "../components/PageHeader";
import { Badge, Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Skeleton } from "../components/ui/skeleton";
import { Switch } from "../components/ui/switch";
import { useApi } from "../hooks/useApi";
import { useNow } from "../hooks/useNow";
import { api } from "../lib/api";
import { normalizeHealth, type ComponentReport } from "../lib/health";
import { cn, copyText } from "../lib/utils";

const ICONS: Record<string, LucideIcon> = {
  llm: Brain, embedding: Layers, search: Globe, stt: AudioLines, vad: Ear, tts: Volume2, database: Database, redis: Network, bots: Bot,
};

function FixHint({ fix }: { fix: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3 rounded-sm border border-line bg-surface-2">
      <div className="flex items-center justify-between border-b border-line px-2.5 py-1 text-[11px] font-medium text-muted">
        How to fix
        <button type="button" className="inline-flex items-center gap-1 rounded-[4px] px-1 py-0.5 hover:bg-hover hover:text-fg" aria-label="Copy fix" onClick={async () => { if (await copyText(fix)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }}>
          {copied ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}{copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="scroll-thin overflow-x-auto whitespace-pre-wrap break-words px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-fg">{fix}</pre>
    </div>
  );
}

function ComponentCard({ c }: { c: ComponentReport }) {
  const Icon = ICONS[c.key] ?? CircleDashed;
  const state = c.state === "ok" ? { tone: "green" as const, label: "Healthy", icon: <CircleCheck /> } : c.state === "down" ? { tone: "red" as const, label: "Needs attention", icon: <CircleX /> } : { tone: "neutral" as const, label: "Not reported", icon: <CircleDashed /> };
  return (
    <Card className={cn("flex flex-col p-4", c.state === "down" && "border-bad/30")}>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-sm border border-line bg-surface-2 text-muted"><Icon className="size-4" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-[13.5px] font-medium">{c.label}</h2>
            <Badge tone={state.tone} className="ml-auto">{state.icon}{state.label}</Badge>
          </div>
          <p className="mt-0.5 text-[12px] text-muted">{c.role}</p>
        </div>
      </div>
      {c.details.length > 0 && (
        <ul className="mt-3 space-y-0.5 border-t border-line pt-3">
          {c.details.map((d, i) => <li key={i} className="truncate font-mono text-[11.5px] text-muted" title={d}>{d}</li>)}
        </ul>
      )}
      {c.error && <p className="mt-3 text-[12.5px] leading-relaxed text-bad">{c.error}</p>}
      {c.fix && <FixHint fix={c.fix} />}
    </Card>
  );
}

export default function HealthPage() {
  const [auto, setAuto] = useState(true);
  const { data, error, loading, reload } = useApi(() => api.health(), [], { pollMs: auto ? 10000 : undefined });
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const now = useNow(1000);
  useEffect(() => {
    if (data) setCheckedAt(Date.now());
  }, [data]);

  const comps = data ? normalizeHealth(data) : [];
  const reported = comps.filter((c) => c.state !== "missing");
  const ok = reported.filter((c) => c.state === "ok").length;
  const down = reported.length - ok;
  const ago = checkedAt ? Math.max(0, Math.round((now - checkedAt) / 1000)) : null;

  return (
    <Page>
      <PageHeader
        title="System health"
        description="Every component runs on your own hardware. Problems come with a suggested fix."
        actions={
          <>
            <label className="flex items-center gap-2 text-[12.5px] text-muted">
              <Switch checked={auto} onCheckedChange={setAuto} aria-label="Auto-refresh every 10 seconds" />Auto-refresh
            </label>
            <Button variant="outline" icon={<RotateCw />} onClick={() => void reload()}>Refresh</Button>
          </>
        }
      />

      {error && !data ? (
        <Card><ErrorState error={error} onRetry={reload} title="The server did not answer the health check" /></Card>
      ) : (
        <>
          <div className={cn("mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border px-4 py-3", !data ? "border-line" : down ? "border-warn/30 bg-[color-mix(in_oklab,var(--mm-amber)_6%,transparent)]" : "border-ok/25 bg-[color-mix(in_oklab,var(--mm-green)_6%,transparent)]")}>
            {loading ? <Skeleton className="h-5 w-64" /> : (
              <>
                <Dot tone={down ? "amber" : "green"} pulse />
                <span className="text-[13.5px] font-medium">{down ? `${down} component${down === 1 ? " needs" : "s need"} attention` : "All systems operational"}</span>
                <span className="text-[12.5px] text-muted">{ok} of {reported.length} healthy</span>
                <span className="ml-auto text-[12px] tabular-nums text-faint">
                  {data?.version && `v${data.version} · `}{ago === null ? "" : ago < 2 ? "Checked just now" : `Checked ${ago}s ago`}
                </span>
              </>
            )}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {loading
              ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-36" />)
              : [...comps].sort((a, b) => (a.state === "down" ? -1 : 0) - (b.state === "down" ? -1 : 0)).map((c) => <ComponentCard key={c.key} c={c} />)}
          </div>
        </>
      )}
    </Page>
  );
}

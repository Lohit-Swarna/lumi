import { agentMeta } from "../lib/agents";
import { ms, timeOfDay } from "../lib/format";
import type { Activity } from "../lib/types";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";

export function AgentChip({ agent, className }: { agent: string; className?: string }) {
  const m = agentMeta(agent);
  const Icon = m.icon;
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center gap-1.5 rounded-[5px] px-1.5 text-[11.5px] font-medium", className)} style={{ color: m.color, background: `color-mix(in oklab, ${m.color} 13%, transparent)` }} title={m.description}>
      <Icon className="size-3" aria-hidden />
      {m.label}
    </span>
  );
}

export function StatusMark({ status }: { status: Activity["status"] }) {
  if (status === "ok") return null;
  return status === "error" ? <Badge tone="red">Error</Badge> : <Badge>Skipped</Badge>;
}

/** Compact row for the live meeting side rail. */
export function ActivityRailItem({ a }: { a: Activity }) {
  const m = agentMeta(a.agent);
  const Icon = m.icon;
  return (
    <div className="relative flex gap-2.5 py-1.5 pl-0.5">
      <span className="mt-[1px] flex size-5 shrink-0 items-center justify-center rounded-[5px]" style={{ color: m.color, background: `color-mix(in oklab, ${m.color} 13%, transparent)` }} title={m.label}>
        <Icon className="size-3" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className={cn("truncate text-[12.5px] text-fg", a.status === "error" && "text-bad", a.status === "skipped" && "text-muted")}>{a.action}</span>
          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-faint">{a.duration_ms ? ms(a.duration_ms) : timeOfDay(a.created_at).slice(0, 5)}</span>
        </div>
        {a.detail && <div className="truncate text-[11.5px] text-muted" title={a.detail}>{a.detail}</div>}
      </div>
    </div>
  );
}

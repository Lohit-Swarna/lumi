import { Ban, Check, Hand } from "lucide-react";
import { Segmented } from "../../components/ui/segmented";
import type { Settings, ToolPolicy } from "../../lib/types";
import { RadioCard, Sub } from "./Joining";

const WEB_SEARCH: { value: ToolPolicy; title: string; body: string; icon: typeof Hand }[] = [
  { value: "ask", title: "Ask first", body: "The first time an answer needs the web, Lumi asks you here. You can allow it once, for the rest of the meeting, or always.", icon: Hand },
  { value: "allow", title: "Always allow", body: "Lumi searches the web whenever an answer needs it, without asking.", icon: Check },
  { value: "never", title: "Never", body: "Lumi answers only from what was said in the meeting and what it already knows, and says so.", icon: Ban },
];

const WAITS = [30, 60, 90, 120, 180];

/** Settings > Tools: when Lumi may use web search (settings.tools). */
export function ToolsSettings({ tools, set, disabled }: { tools: Settings["tools"]; set: (path: string, value: unknown) => void; disabled?: boolean }) {
  const waits = [...new Set([...WAITS, tools.approval_timeout_s])].sort((a, b) => a - b);
  return (
    <div className="space-y-6">
      <Sub title="Web search" description="Searching the web is the one tool Lumi uses. Pick when it may do so during a call.">
        <div role="radiogroup" aria-label="Web search" className="space-y-2">
          {WEB_SEARCH.map((p) => (
            <RadioCard key={p.value} on={tools.web_search === p.value} onSelect={() => set("tools.web_search", p.value)} disabled={disabled} icon={p.icon} title={p.title}>
              {p.body}
            </RadioCard>
          ))}
        </div>
      </Sub>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-line px-3 py-3">
        <div>
          <div className="text-[13px] font-medium text-fg">Wait for your answer</div>
          <div className="mt-0.5 text-[12px] text-muted">If you don't answer in time, Lumi answers without the web and says it didn't search.</div>
        </div>
        <Segmented
          size="sm"
          aria-label="Wait for your answer"
          value={String(tools.approval_timeout_s)}
          onChange={(v) => !disabled && set("tools.approval_timeout_s", Number(v))}
          options={waits.map((s) => ({ value: String(s), label: s >= 60 && s % 60 === 0 ? `${s / 60} min` : s > 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s` }))}
        />
      </div>
    </div>
  );
}

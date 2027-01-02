import { CheckCircle2, Clock, Gavel, ListChecks, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { Summary, WorkItem } from "../../lib/types";
import { cn } from "../../lib/utils";

function Fact({ icon, label, value, onClick }: { icon: ReactNode; label: string; value: ReactNode; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-[11.5px] text-muted [&_svg]:size-3.5">{icon}{label}</span>
      <span className="mt-1 block text-[17px] font-semibold tabular-nums tracking-[-0.01em] text-fg">{value}</span>
    </>
  );
  const cls = "min-w-0 bg-surface-1 px-4 py-3 text-left";
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "transition-colors hover:bg-surface-2 focus-visible:bg-surface-2")}>{body}</button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/**
 * The top of a finished meeting's page: what it was about in a few lines, and the numbers people look for
 * (how long, who, what was decided, what's left to do). The numbers open the matching tab.
 */
export function RecapHero({ summary, items, people, length, onOpen }: {
  summary: Summary;
  items: WorkItem[];
  people: number;
  length: string;
  onOpen: (tab: "notes" | "actions" | "transcript") => void;
}) {
  const open = items.filter((i) => !i.done).length;
  const done = items.length - open;
  const points = (summary.key_points ?? []).slice(0, 3);
  return (
    <section aria-label="At a glance" className="mb-6 overflow-hidden rounded-lg border border-line bg-surface-1">
      <div className="px-5 pb-5 pt-4">
        <div className="text-[12.5px] text-muted">In short</div>
        <p className="mt-1.5 max-w-[68ch] text-[16px] leading-[1.6] text-fg">{summary.overview}</p>
        {summary.decisions.length > 0 ? (
          <div className="mt-4">
            <div className="text-[12.5px] text-muted">Decided</div>
            <ul className="mt-1.5 grid gap-1.5" aria-label="Decided">
              {summary.decisions.slice(0, 3).map((d, i) => (
                <li key={i} className="flex gap-2.5 text-[14px] leading-relaxed text-fg">
                  <span className="mt-[3px] shrink-0 text-violet" aria-hidden>✓</span>
                  <span><span className="lumi-mark">{d}</span></span>
                </li>
              ))}
            </ul>
          </div>
        ) : points.length > 0 && (
          <ul className="mt-3 grid gap-1.5" aria-label="Key points">
            {points.map((p, i) => (
              <li key={i} className="flex gap-2.5 text-[13.5px] leading-relaxed text-muted">
                <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-violet/70" aria-hidden />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-4">
        <Fact icon={<Clock />} label="Length" value={length || "—"} onClick={() => onOpen("transcript")} />
        <Fact icon={<Users />} label="People" value={people} />
        <Fact icon={<Gavel />} label="Decisions" value={summary.decisions.length} onClick={() => onOpen("notes")} />
        <Fact
          icon={open ? <ListChecks /> : <CheckCircle2 />}
          label={open ? "Still to do" : "Action items"}
          value={items.length ? (open ? <>{open}<span className="text-[12.5px] font-normal text-muted"> of {items.length}</span></> : `All ${done} done`) : "None"}
          onClick={() => onOpen("actions")}
        />
      </div>
    </section>
  );
}

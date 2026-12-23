import { useState } from "react";
import type { DayStat } from "../lib/types";
import { cn } from "../lib/utils";

/** Grouped bars for meetings and questions per day; hand-rolled SVG, theme-aware via CSS variables. */
export function ActivityChart({ days, className }: { days: DayStat[]; className?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560;
  const H = 168;
  const padL = 28;
  const padB = 22;
  const padT = 8;
  const max = Math.max(1, ...days.map((d) => Math.max(d.questions, d.meetings)));
  const nice = Math.ceil(max / 5) * 5 || 5;
  const innerH = H - padB - padT;
  const slot = (W - padL) / Math.max(1, days.length);
  const bw = Math.min(14, slot / 4);
  const y = (v: number) => padT + innerH - (v / nice) * innerH;
  const ticks = [0, nice / 2, nice];
  const label = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short" });

  return (
    <div className={cn("relative", className)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Meetings and questions over the last 7 days">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--mm-border)" strokeDasharray={t === 0 ? undefined : "2 4"} />
            <text x={padL - 8} y={y(t) + 3.5} textAnchor="end" className="fill-[var(--mm-text-faint)] text-[10px] tabular-nums">{t}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const cx = padL + slot * i + slot / 2;
          const on = hover === i;
          return (
            <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + slot * i + 2} y={padT} width={slot - 4} height={innerH} rx={4} fill={on ? "var(--mm-hover)" : "transparent"} />
              <rect x={cx - bw - 1.5} y={y(d.meetings)} width={bw} height={Math.max(1, y(0) - y(d.meetings))} rx={2.5} fill="var(--mm-blue)" opacity={0.8} />
              <rect x={cx + 1.5} y={y(d.questions)} width={bw} height={Math.max(1, y(0) - y(d.questions))} rx={2.5} fill="var(--mm-violet)" />
              <text x={cx} y={H - 6} textAnchor="middle" className={cn("text-[10.5px]", on ? "fill-[var(--mm-text)]" : "fill-[var(--mm-text-faint)]")}>{label(d.date)}</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && days[hover] && (
        <div
          className="pointer-events-none absolute top-1 rounded-sm border border-line-strong bg-surface-3 px-2 py-1 text-[11.5px] shadow-elevated"
          style={{ left: `calc(${((padL + slot * hover + slot / 2) / W) * 100}% - 52px)` }}
        >
          <div className="font-medium text-fg">{new Date(`${days[hover].date}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</div>
          <div className="text-muted"><span className="text-blue">{days[hover].meetings}</span> meetings · <span className="text-violet">{days[hover].questions}</span> questions</div>
        </div>
      )}
    </div>
  );
}

export function Sparkline({ values, className, tone = "violet" }: { values: number[]; className?: string; tone?: "violet" | "blue" | "green" }) {
  if (values.length < 2) return null;
  const W = 80;
  const H = 24;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 2 - ((v - min) / (max - min || 1)) * (H - 4)]);
  const d = pts.map(([x, yy], i) => `${i ? "L" : "M"}${x.toFixed(1)},${yy.toFixed(1)}`).join(" ");
  const color = { violet: "var(--mm-violet)", blue: "var(--mm-blue)", green: "var(--mm-green)" }[tone];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn("h-6 w-20", className)} aria-hidden>
      <path d={`${d} L${W},${H} L0,${H} Z`} fill={color} opacity={0.08} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Thin horizontal bar used for durations and counts in tables. */
export function Meter({ value, max, tone = "violet", className }: { value: number; max: number; tone?: "violet" | "blue" | "green" | "amber" | "red" | "neutral"; className?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const color = { violet: "bg-violet/80", blue: "bg-blue/80", green: "bg-ok/80", amber: "bg-warn/80", red: "bg-bad/80", neutral: "bg-faint" }[tone];
  return (
    <span className={cn("block h-1 overflow-hidden rounded-full bg-surface-3", className)}>
      <span className={cn("block h-full rounded-full", color)} style={{ width: `${Math.max(pct, value > 0 ? 3 : 0)}%` }} />
    </span>
  );
}

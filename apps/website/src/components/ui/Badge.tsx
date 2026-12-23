import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

type Tone = "neutral" | "violet" | "blue" | "ok" | "warn";

const tones: Record<Tone, string> = {
  neutral: "border-line text-muted bg-surface-2",
  violet: "border-violet/25 text-violet bg-violet-soft",
  blue: "border-blue/25 text-blue bg-blue-soft",
  ok: "border-ok/25 text-ok bg-ok/10",
  warn: "border-warn/30 text-warn bg-warn/10",
};

export function Badge({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[11.5px] font-medium leading-5 whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

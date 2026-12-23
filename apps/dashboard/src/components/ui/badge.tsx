import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export type Tone = "neutral" | "violet" | "blue" | "green" | "amber" | "red";

const tones: Record<Tone, string> = {
  neutral: "bg-surface-3 text-muted",
  violet: "bg-violet-soft text-violet",
  blue: "bg-blue-soft text-blue",
  green: "bg-[color-mix(in_oklab,var(--mm-green)_13%,transparent)] text-ok",
  amber: "bg-[color-mix(in_oklab,var(--mm-amber)_14%,transparent)] text-warn",
  red: "bg-[color-mix(in_oklab,var(--mm-red)_13%,transparent)] text-bad",
};

export function Badge({ tone = "neutral", className, ...p }: HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] px-1.5 text-[11.5px] font-medium leading-none [&_svg]:size-3",
        tones[tone],
        className,
      )}
      {...p}
    />
  );
}

export function Dot({ tone = "neutral", pulse, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  const color = { neutral: "text-faint", violet: "text-violet", blue: "text-blue", green: "text-ok", amber: "text-warn", red: "text-bad" }[tone];
  return (
    <span className={cn("relative inline-flex size-1.5 shrink-0 rounded-full bg-current", color, pulse && "live-ring", className)} aria-hidden />
  );
}

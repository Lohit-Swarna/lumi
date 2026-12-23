import { useId } from "react";
import { cn } from "../lib/utils";

/** The MeetMind mark (an "M" drawn as a voice waveform), from packages/ui/logo.svg, adapted to both themes. */
export function LogoMark({ className }: { className?: string }) {
  const g = useId();
  return (
    <svg viewBox="0 0 64 64" fill="none" className={cn("size-7", className)} aria-hidden>
      <rect width="64" height="64" rx="14" className="fill-surface-2" />
      <rect x="0.5" y="0.5" width="63" height="63" rx="13.5" className="stroke-line-strong" />
      <path d="M16 42V22l8 12 8-14 8 14 8-12v20" stroke={`url(#${g})`} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <defs>
        <linearGradient id={g} x1="16" y1="20" x2="48" y2="44" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c4b5fd" />
          <stop offset="1" stopColor="#7aa2f7" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      <div className="leading-none">
        <div className="text-[14px] font-semibold tracking-tight text-fg">MeetMind <span className="text-muted">AI</span></div>
      </div>
    </div>
  );
}

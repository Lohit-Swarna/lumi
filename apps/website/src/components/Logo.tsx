import { useId } from "react";
import { cn } from "../lib/cn";

/** The MeetMind mark (an "M" drawn as a voice waveform), inlined from packages/ui/logo.svg. */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden className={className}>
      <rect width="64" height="64" rx="14" fill="#111115" />
      <rect x="0.5" y="0.5" width="63" height="63" rx="13.5" stroke="#26262e" />
      <path
        d="M16 42V22l8 12 8-14 8 14 8-12v20"
        stroke={`url(#${id})`}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <defs>
        <linearGradient id={id} x1="16" y1="20" x2="48" y2="44" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c4b5fd" />
          <stop offset="1" stopColor="#7aa2f7" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark size={26} />
      <span className="text-[15px] font-semibold tracking-[-0.02em] text-fg">
        MeetMind <span className="text-muted font-medium">AI</span>
      </span>
    </span>
  );
}

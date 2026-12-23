import { useId } from "react";
import { cn } from "../lib/utils";

export type MascotState = "idle" | "asking" | "listening" | "paused" | "still";

/**
 * Lumi, the companion orb (packages/ui/mascot.svg), drawn inline so it can animate (brand.md states):
 * idle breathes and blinks, asking hops, listening sends out rings, paused is greyed with closed eyes.
 * Animations stop under prefers-reduced-motion.
 */
export function Mascot({ className, state = "idle", label }: { className?: string; state?: MascotState; label?: string }) {
  const id = useId().replace(/:/g, "");
  const body = `lumi-body-${id}`;
  const glow = `lumi-glow-${id}`;
  return (
    <svg
      viewBox="16 16 224 224"
      fill="none"
      className={cn("size-7 shrink-0 overflow-visible", state !== "still" && `lumi-${state}`, className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <radialGradient id={body} cx="0.38" cy="0.32" r="0.78">
          <stop offset="0" stopColor="#e9e3ff" />
          <stop offset="0.35" stopColor="#b9a4ff" />
          <stop offset="0.75" stopColor="#7f6cf2" />
          <stop offset="1" stopColor="#5b7be8" />
        </radialGradient>
        <radialGradient id={glow} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.55" stopColor="#a78bfa" stopOpacity="0.35" />
          <stop offset="1" stopColor="#a78bfa" stopOpacity="0" />
        </radialGradient>
      </defs>
      {state === "listening" && (
        <>
          <circle className="lumi-ring" cx="128" cy="128" r="104" stroke="#a78bfa" strokeWidth="6" />
          <circle className="lumi-ring" cx="128" cy="128" r="104" stroke="#a78bfa" strokeWidth="6" />
        </>
      )}
      <g className="lumi-body">
        <g className="lumi-orb">
          <circle cx="128" cy="128" r="112" fill={`url(#${glow})`} />
          <circle cx="128" cy="128" r="84" fill={`url(#${body})`} />
          <ellipse cx="100" cy="92" rx="26" ry="15" fill="#ffffff" fillOpacity="0.35" transform="rotate(-24 100 92)" />
        </g>
        {state === "paused" ? (
          <g stroke="#17161f" strokeWidth="9" strokeLinecap="round">
            <path d="M100 134h16" />
            <path d="M140 134h16" />
          </g>
        ) : (
          <g className="lumi-eyes" fill="#17161f">
            <rect x="100" y={state === "asking" ? 110 : 116} width="16" height={state === "asking" ? 36 : 30} rx="8" />
            <rect x="140" y={state === "asking" ? 110 : 116} width="16" height={state === "asking" ? 36 : 30} rx="8" />
          </g>
        )}
      </g>
    </svg>
  );
}

/** The mark used in the sidebar and splash: the orb itself. */
export function LogoMark({ className, state = "idle" }: { className?: string; state?: MascotState }) {
  return <Mascot className={className} state={state} />;
}

export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <LogoMark className="size-7" />
      <div className="text-[15px] font-semibold leading-none tracking-[-0.01em] text-fg">Lumi</div>
    </div>
  );
}

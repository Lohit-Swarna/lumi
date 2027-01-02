import { useId, type CSSProperties } from "react";
import { cn } from "../lib/cn";

export type MascotState = "idle" | "asking" | "listening" | "thinking" | "speaking" | "paused";

/**
 * Lumi: a round violet light with two eyes, the same shape as public/logo.svg. Every state is pure CSS
 * (see `.lumi` in styles.css), so it costs nothing to keep on screen and settles into a still pose when
 * the visitor prefers reduced motion. `size` is the width and the height: Lumi is round.
 */
export function Mascot({
  state = "idle",
  size = 64,
  tone = "glow",
  label,
  className,
  style,
  look,
}: {
  state?: MascotState;
  size?: number;
  /** glow: the site's Lumi, a flat violet light with one soft highlight and dark eyes; violet: flat brand mark with white eyes */
  tone?: "glow" | "violet" | "lilac";
  /** when set, the mascot is announced as an image with this label; otherwise it is decorative */
  label?: string;
  className?: string;
  style?: CSSProperties;
  /** where the eyes look, each from -1 to 1 (the hero's Lumi follows the pointer); only used when idle */
  look?: { x: number; y: number };
}) {
  const id = useId().replace(/:/g, "");
  const clip = `lumi-clip-${id}`;
  const shine = `lumi-shine-${id}`;
  const grad = `lumi-grad-${id}`;
  const body = tone === "glow" ? "#8c76f5" : tone === "violet" ? "#6f55e8" : "#b9a6ff";
  const eye = tone === "violet" ? "#ffffff" : "#1e1c22";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 200 200"
      fill="none"
      data-state={state}
      className={cn("lumi", className)}
      style={style}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <defs>
        <radialGradient id={grad} cx="0.42" cy="0.36" r="0.75">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#e7e0ff" />
          <stop offset="1" stopColor="#9f86ff" />
        </radialGradient>
        <linearGradient id={shine} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={clip}>
          <circle cx="100" cy="100" r="88" />
        </clipPath>
      </defs>
      <circle className="lumi-ring" cx="100" cy="100" r="92" />
      <circle className="lumi-ring lumi-ring-2" cx="100" cy="100" r="88" />
      <g className="lumi-hop">
        <g className="lumi-orb">
          <circle cx="100" cy="100" r="88" fill={body} />
          <path d="M30 88c9-34 38-58 74-58 14 0 27 3 38 9-48-2-86 18-112 49z" fill="#ffffff" fillOpacity="0.22" />
          <g clipPath={`url(#${clip})`}>
            <rect className="lumi-shimmer" x="-60" y="-10" width="70" height="220" fill={`url(#${shine})`} transform="rotate(18 100 100)" />
          </g>
        </g>
        <g
          className="lumi-eyes"
          style={look && state === "idle" ? { transform: `translate(${(look.x * 12).toFixed(1)}px, ${(look.y * 10).toFixed(1)}px)` } : undefined}
        >
          <rect className="lumi-eye" x="68" y="82" width="18" height="36" rx="9" fill={eye} />
          <rect className="lumi-eye lumi-eye-r" x="114" y="82" width="18" height="36" rx="9" fill={eye} />
          <rect className="lumi-eye-closed" x="64" y="100" width="26" height="8" rx="4" fill={eye} />
          <rect className="lumi-eye-closed" x="110" y="100" width="26" height="8" rx="4" fill={eye} />
        </g>
      </g>
    </svg>
  );
}

import { useId, type CSSProperties } from "react";
import { cn } from "../lib/cn";

export type MascotState = "idle" | "asking" | "listening" | "thinking" | "speaking" | "paused";

/**
 * Lumi: a soft violet oval with two eyes, the same shape as public/logo.svg. Every state is pure CSS
 * (see `.lumi` in styles.css), so it costs nothing to keep on screen and settles into a still pose when
 * the visitor prefers reduced motion. `size` is the width; the oval is a fifth taller than it is wide.
 */
export function Mascot({
  state = "idle",
  size = 64,
  tone = "violet",
  label,
  className,
  style,
  look,
}: {
  state?: MascotState;
  size?: number;
  /** violet with white eyes (the brand mark), or lilac with ink eyes (softer, for colour blocks) */
  tone?: "violet" | "lilac";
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
  const body = tone === "violet" ? "#7b5cff" : "#b9a6ff";
  const eye = tone === "violet" ? "#ffffff" : "#111014";
  return (
    <svg
      width={size}
      height={Math.round(size * 1.2)}
      viewBox="0 0 200 240"
      fill="none"
      data-state={state}
      className={cn("lumi", className)}
      style={style}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <defs>
        <linearGradient id={shine} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={clip}>
          <ellipse cx="100" cy="120" rx="80" ry="102" />
        </clipPath>
      </defs>
      <ellipse className="lumi-ring" cx="100" cy="120" rx="84" ry="106" />
      <ellipse className="lumi-ring lumi-ring-2" cx="100" cy="120" rx="80" ry="102" />
      <g className="lumi-hop">
        <g className="lumi-orb">
          <ellipse cx="100" cy="120" rx="80" ry="102" fill={body} />
          <g clipPath={`url(#${clip})`}>
            <rect className="lumi-shimmer" x="-60" y="10" width="70" height="240" fill={`url(#${shine})`} transform="rotate(18 100 120)" />
          </g>
        </g>
        <g
          className="lumi-eyes"
          style={look && state === "idle" ? { transform: `translate(${(look.x * 12).toFixed(1)}px, ${(look.y * 10).toFixed(1)}px)` } : undefined}
        >
          <rect className="lumi-eye" x="66" y="104" width="18" height="38" rx="9" fill={eye} />
          <rect className="lumi-eye lumi-eye-r" x="116" y="104" width="18" height="38" rx="9" fill={eye} />
          <rect className="lumi-eye-closed" x="62" y="124" width="26" height="8" rx="4" fill={eye} />
          <rect className="lumi-eye-closed" x="112" y="124" width="26" height="8" rx="4" fill={eye} />
        </g>
      </g>
    </svg>
  );
}

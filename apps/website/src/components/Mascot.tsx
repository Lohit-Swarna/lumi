import { useId, type CSSProperties } from "react";
import { cn } from "../lib/cn";

export type MascotState = "idle" | "asking" | "listening" | "thinking" | "speaking" | "paused";

/**
 * Lumi, drawn from the same shapes as packages/ui/mascot.svg (a glowing orb with two eyes).
 * Every state is pure CSS (see `.lumi` in styles.css), so it costs nothing to keep on screen and
 * settles into a still pose when the visitor prefers reduced motion.
 */
export function Mascot({
  state = "idle",
  size = 64,
  glow = false,
  flat = true,
  label,
  className,
  style,
  look,
}: {
  state?: MascotState;
  size?: number;
  /** the soft halo around the orb (the older glowing style) */
  glow?: boolean;
  /** the site's sticker style: a flat lilac orb with an ink outline */
  flat?: boolean;
  /** when set, the mascot is announced as an image with this label; otherwise it is decorative */
  label?: string;
  className?: string;
  style?: CSSProperties;
  /** where the eyes look, each from -1 to 1 (the hero's orb follows the pointer); only used when idle */
  look?: { x: number; y: number };
}) {
  const id = useId().replace(/:/g, "");
  const body = `lumi-body-${id}`;
  const halo = `lumi-halo-${id}`;
  const clip = `lumi-clip-${id}`;
  const shine = `lumi-shine-${id}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      data-state={state}
      className={cn("lumi", className)}
      style={style}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <defs>
        <radialGradient id={body} cx="0.38" cy="0.32" r="0.78">
          <stop offset="0" stopColor="#e9e3ff" />
          <stop offset="0.35" stopColor="#b9a4ff" />
          <stop offset="0.75" stopColor="#7f6cf2" />
          <stop offset="1" stopColor="#5b7be8" />
        </radialGradient>
        <radialGradient id={halo} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.55" stopColor="#a78bfa" stopOpacity="0.35" />
          <stop offset="1" stopColor="#a78bfa" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={shine} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={clip}>
          <circle cx="128" cy="128" r="84" />
        </clipPath>
      </defs>
      {glow && <circle className="lumi-glow" cx="128" cy="128" r="124" fill={`url(#${halo})`} />}
      <circle className="lumi-ring" cx="128" cy="128" r="88" />
      <circle className="lumi-ring lumi-ring-2" cx="128" cy="128" r="84" />
      <g className="lumi-hop">
        <g className="lumi-orb">
          {flat ? (
            <>
              <circle cx="128" cy="128" r="84" fill="#b9a2ff" stroke="#15121f" strokeWidth="8" />
              <ellipse cx="98" cy="90" rx="20" ry="11" fill="#ffffff" transform="rotate(-28 98 90)" />
            </>
          ) : (
            <>
              <circle cx="128" cy="128" r="84" fill={`url(#${body})`} />
              <ellipse cx="100" cy="92" rx="26" ry="15" fill="#ffffff" fillOpacity="0.35" transform="rotate(-24 100 92)" />
            </>
          )}
          <g clipPath={`url(#${clip})`}>
            <rect className="lumi-shimmer" x="-60" y="30" width="70" height="200" fill={`url(#${shine})`} transform="rotate(18 128 128)" />
          </g>
        </g>
        <g
          className="lumi-eyes"
          style={look && state === "idle" ? { transform: `translate(${(look.x * 12).toFixed(1)}px, ${(look.y * 9).toFixed(1)}px)` } : undefined}
        >
          <rect className="lumi-eye" x="100" y="116" width="16" height="30" rx="8" fill="#17161f" />
          <rect className="lumi-eye lumi-eye-r" x="140" y="116" width="16" height="30" rx="8" fill="#17161f" />
          <rect className="lumi-eye-closed" x="96" y="132" width="24" height="7" rx="3.5" fill="#17161f" />
          <rect className="lumi-eye-closed" x="136" y="132" width="24" height="7" rx="3.5" fill="#17161f" />
        </g>
      </g>
    </svg>
  );
}

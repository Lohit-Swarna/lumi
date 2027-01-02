import type { LucideIcon } from "lucide-react";
import { cn } from "../../lib/cn";

export type Tone = "violet" | "rose" | "amber" | "mint" | "sky" | "ink";

const TONES: Record<Tone, string> = {
  violet: "from-[#8c76f5] to-[#5a3ed6]",
  rose: "from-[#f59ac2] to-[#c2407e]",
  amber: "from-[#ffd27a] to-[#e08a2c]",
  mint: "from-[#8fe3b8] to-[#1d9b66]",
  sky: "from-[#93c5fd] to-[#3b6fd8]",
  ink: "from-[#5a5561] to-[#1e1c22]",
};

/** Lumi's icon style: a glyph on a small glossy tile in one of six tones, with a soft light on top. */
export function IconTile({ icon: I, tone = "violet", size = 40, className, children }: { icon?: LucideIcon; tone?: Tone; size?: number; className?: string; children?: React.ReactNode }) {
  return (
    <span
      aria-hidden
      className={cn("relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br text-white shadow-[0_1px_0_rgba(255,255,255,0.45)_inset,0_8px_18px_-8px_rgba(40,20,90,0.55)]", TONES[tone], className)}
      style={{ width: size, height: size, borderRadius: size * 0.28 }}
    >
      <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-transparent" />
      {I ? <I size={size * 0.48} strokeWidth={2} className="relative drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]" /> : <span className="relative">{children}</span>}
    </span>
  );
}

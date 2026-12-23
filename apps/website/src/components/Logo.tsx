import { cn } from "../lib/cn";
import { Mascot } from "./Mascot";

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <Mascot size={28} glow={false} className="lumi-small" />
      <span className="text-[16px] font-semibold tracking-[-0.02em] text-fg">Lumi</span>
    </span>
  );
}

import { cn } from "../lib/cn";
import { Mascot } from "./Mascot";

export function Logo({ className, light = false }: { className?: string; light?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <Mascot size={34} className="lumi-small" />
      <span className={cn("text-[22px] font-extrabold tracking-[-0.03em] [font-stretch:125%]", light ? "text-paper" : "text-ink")}>Lumi</span>
    </span>
  );
}

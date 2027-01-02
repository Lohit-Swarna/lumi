import { cn } from "../lib/cn";
import { Mascot } from "./Mascot";

export function Logo({ className, light = false }: { className?: string; light?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <Mascot size={20} className="lumi-small" />
      <span className={cn("text-[20px] font-semibold tracking-[-0.035em]", light ? "text-paper" : "text-ink")}>Lumi</span>
    </span>
  );
}

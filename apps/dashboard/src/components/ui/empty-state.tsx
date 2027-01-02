import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/** Quiet, centred empty state: a small icon, one line saying what will appear here, how to get it, and at most one action. */
export function EmptyState({ icon, title, children, action, className, compact }: { icon: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string; compact?: boolean }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 text-center", compact ? "py-8" : "py-14", className)}>
      <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-surface-2 text-faint [&_svg]:size-[18px]" aria-hidden>{icon}</div>
      <p className="text-[14px] font-medium text-fg">{title}</p>
      {children && <div className="mt-1 max-w-[34ch] text-[13px] leading-relaxed text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/** Quiet, centred empty state: an outlined icon tile, one line of title, a short explanation and at most one action. */
export function EmptyState({ icon, title, children, action, className, compact }: { icon: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string; compact?: boolean }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 text-center", compact ? "py-8" : "py-14", className)}>
      <div className="relative mb-4">
        <div className="absolute -inset-3 rounded-[18px] border border-dashed border-line" aria-hidden />
        <div className="flex size-10 items-center justify-center rounded-md border border-line-strong bg-surface-2 text-muted [&_svg]:size-[18px]">{icon}</div>
      </div>
      <p className="text-[13.5px] font-medium text-fg">{title}</p>
      {children && <div className="mt-1 max-w-sm text-[12.5px] leading-relaxed text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

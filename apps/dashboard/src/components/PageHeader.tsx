import type { ReactNode } from "react";
import { cn } from "../lib/utils";

export function PageHeader({ title, description, actions, eyebrow, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-6", className)}>
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5 text-[12px] text-muted">{eyebrow}</div>}
        <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-fg">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Page({ children, className, wide }: { children: ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn("mx-auto w-full px-4 pb-16 pt-6 sm:px-8 sm:pt-8", wide ? "max-w-[1400px]" : "max-w-[1160px]", className)}>{children}</div>;
}

export function SectionLabel({ children, className, actions }: { children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <div className={cn("mb-2.5 flex items-center justify-between", className)}>
      <h2 className="text-[12px] font-medium text-muted">{children}</h2>
      {actions}
    </div>
  );
}

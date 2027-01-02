import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A desktop window with traffic lights and a title, for real screens of the app. */
export function WindowFrame({ title, children, className, bar = true }: { title?: ReactNode; children: ReactNode; className?: string; bar?: boolean }) {
  return (
    <div className={cn("overflow-hidden rounded-[14px] border border-[var(--glass-line)] bg-[var(--panel)] shadow-[0_1px_0_var(--glass-hi)_inset,0_40px_80px_-30px_rgba(20,10,50,0.55),0_12px_30px_-18px_rgba(20,10,50,0.4)]", className)}>
      {bar && (
        <div className="flex h-9 items-center gap-2 border-b border-fx/[0.08] bg-fx/[0.03] px-3.5">
          <span className="flex gap-1.5" aria-hidden>
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
          </span>
          {title && <span className="mx-auto truncate pr-10 text-[12px] text-muted">{title}</span>}
        </div>
      )}
      {children}
    </div>
  );
}

/** A phone with a rounded screen and a small island. */
export function PhoneFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("relative rounded-[44px] bg-[#111014] p-[10px] shadow-[0_0_0_1.5px_rgba(255,255,255,0.08)_inset,0_40px_80px_-30px_rgba(20,10,50,0.6)]", className)}>
      <div className="absolute left-1/2 top-[18px] z-10 h-[22px] w-[84px] -translate-x-1/2 rounded-full bg-black" aria-hidden />
      <div className="overflow-hidden rounded-[34px]">{children}</div>
    </div>
  );
}

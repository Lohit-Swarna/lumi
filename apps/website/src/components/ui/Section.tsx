import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Reveal } from "./Reveal";

/** A section of the grid: a framed column with a hairline under it. */
export function Section({
  id,
  children,
  className,
  frameClassName,
  labelledBy,
  dark = false,
}: {
  id: string;
  children: ReactNode;
  className?: string;
  frameClassName?: string;
  labelledBy?: string;
  dark?: boolean;
}) {
  return (
    <section id={id} aria-labelledby={labelledBy ?? `${id}-title`} className={cn("relative border-b border-line", dark && "overflow-hidden bg-[#0d0c13]", className)}>
      <div className={cn("frame", dark && "frame-dark", frameClassName)}>{children}</div>
    </section>
  );
}

/** The heading cell that opens a section: a small label, a big title and an optional line under it. */
export function SectionHeader({
  id,
  eyebrow,
  title,
  children,
  className,
  align = "left",
  dark = false,
}: {
  id: string;
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
  align?: "left" | "center";
  dark?: boolean;
}) {
  return (
    <Reveal className={cn("px-5 pb-12 pt-20 sm:px-10 sm:pb-16 sm:pt-28", align === "center" && "text-center", className)}>
      <p className={cn("text-[12.5px] uppercase tracking-[0.14em]", dark ? "text-muted" : "text-muted")}>
        <span className="mr-2.5 inline-block h-[6px] w-[6px] rounded-full bg-lilac align-[2px] shadow-[0_0_10px_rgba(214,204,255,0.9)]" aria-hidden />
        {eyebrow}
      </p>
      <h2 id={`${id}-title`} className={cn("mt-5 max-w-[920px] text-title text-balance", align === "center" && "mx-auto", "text-ink")}>
        {title}
      </h2>
      {children ? (
        <p className={cn("mt-6 max-w-[620px] text-[18px] leading-relaxed text-pretty sm:text-[19px]", align === "center" && "mx-auto", "text-muted")}>
          {children}
        </p>
      ) : null}
    </Reveal>
  );
}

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
    <section id={id} aria-labelledby={labelledBy ?? `${id}-title`} className={cn("relative border-b", dark ? "border-white/15 bg-ink text-paper" : "border-line", className)}>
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
      <p className={cn("text-[14px]", dark ? "text-paper/60" : "text-muted")}>
        <span className="mr-2 inline-block h-[9px] w-[7px] rounded-[50%] bg-violet-brand align-[1px]" aria-hidden />
        {eyebrow}
      </p>
      <h2 id={`${id}-title`} className={cn("mt-5 max-w-[920px] text-title text-balance", align === "center" && "mx-auto", dark ? "text-paper" : "text-ink")}>
        {title}
      </h2>
      {children ? (
        <p className={cn("mt-6 max-w-[620px] text-[18px] leading-relaxed text-pretty sm:text-[19px]", align === "center" && "mx-auto", dark ? "text-paper/70" : "text-muted")}>
          {children}
        </p>
      ) : null}
    </Reveal>
  );
}

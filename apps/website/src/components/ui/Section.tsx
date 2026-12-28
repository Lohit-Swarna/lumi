import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Reveal } from "./Reveal";

export function Section({
  id,
  children,
  className,
  labelledBy,
}: {
  id: string;
  children: ReactNode;
  className?: string;
  labelledBy?: string;
}) {
  return (
    <section id={id} aria-labelledby={labelledBy ?? `${id}-title`} className={cn("relative py-20 sm:py-28", className)}>
      <div className="page">{children}</div>
    </section>
  );
}

/** Eyebrow + heading + lede, left aligned with a comfortable measure. */
export function SectionHeader({
  id,
  eyebrow,
  title,
  children,
  className,
  align = "left",
}: {
  id: string;
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
  align?: "left" | "center";
}) {
  return (
    <Reveal className={cn("max-w-2xl", align === "center" && "mx-auto text-center", className)}>
      <span className="sr-only">{eyebrow}: </span>
      <h2 id={`${id}-title`} className="text-title text-ink text-balance">
        {title}
      </h2>
      {children ? <p className="mt-5 text-[19px] leading-relaxed text-muted text-pretty">{children}</p> : null}
    </Reveal>
  );
}

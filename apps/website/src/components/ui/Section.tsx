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
      <p className={cn("eyebrow flex items-center gap-2", align === "center" && "justify-center")}>
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-violet" />
        {eyebrow}
      </p>
      <h2 id={`${id}-title`} className="mt-4 text-title font-semibold text-fg text-balance">
        {title}
      </h2>
      {children ? <p className="mt-5 text-[17px] leading-relaxed text-muted text-pretty">{children}</p> : null}
    </Reveal>
  );
}

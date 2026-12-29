import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "ink";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium select-none " +
  "transition-[background-color,border-color,color] duration-[180ms] ease-[var(--mm-ease)] " +
  "disabled:pointer-events-none disabled:opacity-50 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet";

/* Soft pills: a warm white one for the main action, a glass one beside it. */
const variants: Record<Variant, string> = {
  primary: "bg-ink text-paper shadow-[0_0_0_1px_rgba(255,255,255,0.1),0_10px_30px_-10px_rgba(214,204,255,0.45)] hover:bg-white",
  secondary: "glass text-ink hover:bg-white/10",
  ink: "bg-ink text-paper hover:bg-white",
  ghost: "text-ink/80 hover:text-ink hover:bg-white/5",
};

const sizes: Record<Size, string> = {
  sm: "h-9 px-4 text-[14px] rounded-full",
  md: "h-11 px-5 text-[15px] rounded-full",
  lg: "h-13 px-7 text-[16px] rounded-full",
};

interface Common {
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
}

export function buttonClass(variant: Variant = "primary", size: Size = "md", className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  children,
  type = "button",
  ...rest
}: Common & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </button>
  );
}

/** A link styled as a button. External links open in a new tab without leaking the referrer. */
export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  children,
  href,
  external,
  ...rest
}: Common & AnchorHTMLAttributes<HTMLAnchorElement> & { external?: boolean }) {
  return (
    <a
      href={href}
      className={buttonClass(variant, size, className)}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...rest}
    >
      {children}
    </a>
  );
}

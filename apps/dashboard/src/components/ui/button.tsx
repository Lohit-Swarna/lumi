import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "../../lib/utils";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "danger-soft" | "danger-ghost";
export type ButtonSize = "sm" | "md" | "lg" | "icon" | "icon-sm";

const variants: Record<ButtonVariant, string> = {
  primary:
    "bg-violet-strong text-white hover:bg-[color-mix(in_oklab,var(--mm-violet-strong)_88%,white)] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] light:hover:bg-[color-mix(in_oklab,var(--mm-violet-strong)_88%,black)]",
  secondary: "bg-surface-3 text-fg hover:bg-[color-mix(in_oklab,var(--mm-surface-3)_80%,var(--mm-text))] light:hover:bg-[color-mix(in_oklab,var(--mm-surface-3)_92%,black)]",
  outline: "border border-line-strong bg-surface-1 text-fg hover:bg-surface-2",
  ghost: "text-muted hover:bg-hover hover:text-fg",
  danger: "bg-[color-mix(in_oklab,var(--mm-red)_72%,black)] text-white hover:bg-[color-mix(in_oklab,var(--mm-red)_80%,black)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] light:bg-bad light:hover:bg-[color-mix(in_oklab,var(--mm-red)_88%,black)]",
  "danger-soft": "border border-bad/30 bg-[color-mix(in_oklab,var(--mm-red)_10%,transparent)] text-bad hover:bg-[color-mix(in_oklab,var(--mm-red)_17%,transparent)]",
  "danger-ghost": "text-bad hover:bg-[color-mix(in_oklab,var(--mm-red)_12%,transparent)]",
};
const sizes: Record<ButtonSize, string> = {
  sm: "h-7 px-2.5 text-[12.5px] gap-1.5",
  md: "h-8 px-3 text-[13px] gap-2",
  lg: "h-10 px-4 text-sm gap-2",
  icon: "size-8",
  "icon-sm": "size-7",
};

export const buttonBase =
  "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-sm font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

/** Button classes for elements that are not <button>, e.g. router links. */
export function buttonVariants({ variant = "secondary", size = "md", className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(buttonBase, variants[variant], sizes[size], className);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading, icon, children, className, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonVariants({ variant, size, className })}
      {...rest}
    >
      {loading ? <Loader2 className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

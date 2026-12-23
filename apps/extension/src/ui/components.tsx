import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useId } from "react";
import { Check } from "lucide-react";

export const ICON = { size: 16, strokeWidth: 1.75 } as const;
export const ICON_SM = { size: 14, strokeWidth: 1.75 } as const;

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Lumi, the companion orb (packages/ui/mascot.svg). `asking` makes it hop, as in the "Can I join in?" prompt. */
export function Logo({ size = 22, asking = false }: { size?: number; asking?: boolean }) {
  return <img src="/mascot.svg" width={size} height={size} alt="" className={cx("block shrink-0 scale-[1.14]", asking && "lumi-hop")} draggable={false} />;
}

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary",
  size = "md",
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  const base =
    "inline-flex items-center justify-center gap-1.5 rounded-sm font-medium select-none whitespace-nowrap transition-[background-color,border-color,color,opacity] mm-ease disabled:opacity-45";
  const sizes = { sm: "h-7 px-2.5 text-[12px]", md: "h-8 px-3 text-[12.5px]", lg: "h-9 px-3.5 text-[13px]" };
  const variants: Record<Variant, string> = {
    primary:
      "bg-violet-strong text-white hover:enabled:bg-violet border border-transparent shadow-[0_1px_0_rgba(255,255,255,0.12)_inset] light:hover:enabled:bg-violet-strong/90",
    secondary: "bg-surface-2 text-fg border border-line hover:enabled:bg-surface-3 hover:enabled:border-line-strong",
    ghost: "bg-transparent text-muted border border-transparent hover:enabled:text-fg hover:enabled:bg-surface-2",
    danger: "bg-bad/12 text-bad border border-bad/25 hover:enabled:bg-bad/18",
  };
  return (
    <button type="button" className={cx(base, sizes[size], variants[variant], className)} {...rest}>
      {children}
    </button>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted transition-colors mm-ease hover:enabled:bg-surface-2 hover:enabled:text-fg disabled:opacity-40",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
  tone = "violet",
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  tone?: "violet" | "warn";
}) {
  const id = useId();
  return (
    <div className={cx("flex items-start justify-between gap-4 py-3", disabled && "opacity-50")}>
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <div className="text-[13px] font-medium text-fg">{label}</div>
        {description && <div className="mt-0.5 text-[12px] leading-[1.45] text-muted">{description}</div>}
      </label>
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          "relative mt-0.5 inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full border transition-colors mm-ease",
          checked ? (tone === "warn" ? "border-warn/60 bg-warn/80" : "border-violet-strong bg-violet-strong") : "border-line-strong bg-line-strong",
        )}
      >
        <span
          className={cx(
            "inline-block h-3 w-3 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.3)] transition-transform mm-ease",
            checked ? "translate-x-[14px]" : "translate-x-[2px]",
          )}
        />
      </button>
    </div>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-[1.45] text-fg">
      <span className="relative mt-[1px] inline-flex h-4 w-4 shrink-0">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer h-4 w-4 cursor-pointer appearance-none rounded-[4px] border border-line-strong bg-surface-1 transition-colors mm-ease checked:border-violet-strong checked:bg-violet-strong"
        />
        <Check size={12} strokeWidth={2.5} className="pointer-events-none absolute left-[2px] top-[2px] text-white opacity-0 peer-checked:opacity-100" />
      </span>
      <span>{children}</span>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = "md",
  label,
}: {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  size?: "sm" | "md";
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex w-full rounded-sm border border-line bg-surface-1 p-0.5">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={active}
            title={o.hint}
            onClick={() => onChange(o.value)}
            className={cx(
              "flex-1 rounded-[5px] px-2 font-medium transition-[background-color,color] mm-ease",
              size === "sm" ? "h-6 text-[11.5px]" : "h-7 text-[12px]",
              active ? "bg-surface-3 text-fg shadow-[0_1px_0_rgba(255,255,255,0.04)_inset]" : "text-muted hover:text-fg",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export type Tone = "ok" | "warn" | "bad" | "idle" | "violet" | "rec";

export function Dot({ tone, pulse = false }: { tone: Tone; pulse?: boolean }) {
  const colors: Record<Tone, string> = {
    ok: "bg-ok",
    warn: "bg-warn",
    bad: "bg-bad",
    idle: "bg-faint",
    violet: "bg-violet",
    rec: "bg-bad",
  };
  return <span aria-hidden className={cx("inline-block h-1.5 w-1.5 shrink-0 rounded-full", colors[tone], pulse && "mm-rec-dot")} />;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-md border border-line bg-surface-1", className)}>{children}</div>;
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("text-[11px] font-medium uppercase tracking-[0.06em] text-faint", className)}>{children}</div>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="rounded-[4px] border border-line bg-surface-2 px-1 font-mono text-[10.5px] text-muted">{children}</span>;
}

export function Banner({ tone, title, children, action }: { tone: "bad" | "warn" | "info"; title: string; children?: ReactNode; action?: ReactNode }) {
  const tones = {
    bad: "border-bad/25 bg-bad/[0.07]",
    warn: "border-warn/25 bg-warn/[0.07]",
    info: "border-blue/25 bg-blue-soft",
  };
  const titleTone = { bad: "text-bad", warn: "text-warn", info: "text-blue" };
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cx("rounded-md border px-3 py-2.5", tones[tone])}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={cx("text-[12.5px] font-medium", titleTone[tone])}>{title}</div>
          {children && <div className="mt-0.5 text-[12px] leading-[1.45] text-muted">{children}</div>}
        </div>
        {action}
      </div>
    </div>
  );
}

export function LevelMeter({ level }: { level: number }) {
  // level is RMS 0..1; speech sits around 0.02-0.2, so use a log-ish scale
  const pct = Math.max(0, Math.min(1, Math.log10(1 + level * 60) / Math.log10(61)));
  const bars = 16;
  const lit = Math.round(pct * bars);
  return (
    <div className="flex h-3 items-end gap-[2px]" aria-hidden>
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          className={cx("w-[3px] rounded-[1px] transition-[height,background-color] duration-150", i < lit ? "bg-violet" : "bg-surface-3")}
          style={{ height: `${30 + (i / bars) * 70}%` }}
        />
      ))}
    </div>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className="animate-spin text-violet" aria-hidden>
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.75" fill="none" />
      <path d="M14.25 8A6.25 6.25 0 0 0 8 1.75" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" fill="none" />
    </svg>
  );
}

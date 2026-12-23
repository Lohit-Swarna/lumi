import * as S from "@radix-ui/react-switch";
import { useId, type ReactNode } from "react";
import { cn } from "../../lib/utils";

export function Switch({ className, ...p }: S.SwitchProps) {
  return (
    <S.Root
      className={cn(
        "relative inline-flex h-[18px] w-8 shrink-0 cursor-pointer items-center rounded-full border border-line-strong bg-surface-3 transition-colors data-[state=checked]:border-violet-strong data-[state=checked]:bg-violet-strong disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...p}
    >
      <S.Thumb className="block size-3 translate-x-[2px] rounded-full bg-muted shadow transition-transform duration-150 data-[state=checked]:translate-x-[15px] data-[state=checked]:bg-white" />
    </S.Root>
  );
}

/** A labelled switch row, used in forms. */
export function SwitchRow({ label, hint, checked, onCheckedChange, disabled }: { label: ReactNode; hint?: ReactNode; checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6 py-1">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-[13px] font-medium text-fg">{label}</span>
        {hint && <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">{hint}</span>}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} className="mt-0.5" />
    </div>
  );
}

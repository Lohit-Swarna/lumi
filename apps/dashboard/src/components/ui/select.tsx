import * as S from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { fieldBase } from "./input";

// Radix Select does not allow "" as an item value; map it to a sentinel.
const EMPTY = "__empty__";
const toRadix = (v: string) => (v === "" ? EMPTY : v);
const fromRadix = (v: string) => (v === EMPTY ? "" : v);

export interface SelectOption {
  value: string;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export function Select({ value, onValueChange, options, placeholder, className, id, disabled, "aria-label": ariaLabel, size = "md" }: {
  value: string;
  onValueChange: (v: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
  size?: "sm" | "md";
}) {
  return (
    <S.Root value={toRadix(value)} onValueChange={(v) => onValueChange(fromRadix(v))} disabled={disabled}>
      <S.Trigger
        id={id}
        aria-label={ariaLabel}
        className={cn(fieldBase, "inline-flex items-center justify-between gap-2 text-left data-[placeholder]:text-faint", size === "sm" ? "h-7 text-[12.5px]" : "h-8", className)}
      >
        <span className="truncate"><S.Value placeholder={placeholder} /></span>
        <S.Icon><ChevronDown className="size-3.5 text-faint" /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={4} className="z-[70] max-h-[min(360px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-line-strong bg-surface-2 shadow-elevated data-[state=open]:animate-[pop-in_140ms_var(--mm-ease)]">
          <S.Viewport className="scroll-thin p-1">
            {options.map((o) => (
              <S.Item
                key={o.value || EMPTY}
                value={toRadix(o.value)}
                disabled={o.disabled}
                className="relative flex min-h-8 cursor-default select-none items-center gap-2 rounded-[5px] py-1.5 pl-2 pr-8 text-[13px] text-fg outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-hover"
              >
                <div className="min-w-0">
                  <S.ItemText>{o.label}</S.ItemText>
                  {o.hint && <div className="text-[11.5px] text-muted">{o.hint}</div>}
                </div>
                <S.ItemIndicator className="absolute right-2"><Check className="size-3.5 text-violet" /></S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}

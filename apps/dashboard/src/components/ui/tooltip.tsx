import * as T from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export const TooltipProvider = T.Provider;

export function Tooltip({ content, children, side = "top" }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  if (!content) return <>{children}</>;
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={6} className="z-[80] max-w-xs rounded-sm border border-line-strong bg-surface-3 px-2 py-1 text-[12px] leading-snug text-fg shadow-elevated data-[state=delayed-open]:animate-[pop-in_120ms_var(--mm-ease)]">
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({ title, description, children, className, footer, hideClose }: { title: ReactNode; description?: ReactNode; children?: ReactNode; className?: string; footer?: ReactNode; hideClose?: boolean }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-overlay data-[state=open]:animate-[fade-in_160ms_var(--mm-ease)]" />
      <D.Content
        className={cn(
          "fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 rounded-lg border border-line-strong bg-surface-1 shadow-elevated outline-none data-[state=open]:animate-[dialog-in_200ms_var(--mm-ease)]",
          className,
        )}
      >
        <div className="flex items-start gap-3 px-5 pb-2 pt-5">
          <div className="min-w-0 flex-1">
            <D.Title className="text-[15px] font-semibold tracking-tight">{title}</D.Title>
            {description ? <D.Description className="mt-1 text-[13px] leading-relaxed text-muted">{description}</D.Description> : <D.Description className="sr-only">{String(title)}</D.Description>}
          </div>
          {!hideClose && (
            <D.Close className="-mr-1 -mt-1 rounded-sm p-1 text-faint transition-colors hover:bg-hover hover:text-fg" aria-label="Close">
              <X className="size-4" />
            </D.Close>
          )}
        </div>
        {children && <div className="px-5 py-2">{children}</div>}
        {footer && <div className="flex justify-end gap-2 px-5 pb-5 pt-3">{footer}</div>}
      </D.Content>
    </D.Portal>
  );
}

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "../lib/cn";

/** An accessible modal on the browser's own <dialog>: focus is trapped, Escape and the backdrop close it. */
export function Modal({
  open,
  onClose,
  label,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
    } else if (!open && d.open) {
      if (typeof d.close === "function") d.close();
      else d.removeAttribute("open");
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cn("lumi-modal w-[min(440px,calc(100vw-2rem))] rounded-xl border border-line bg-surface-1 p-0 text-fg shadow-2xl", className)}
    >
      {open && (
        <div className="relative p-7 sm:p-8">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-sm text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
          {children}
        </div>
      )}
    </dialog>
  );
}

import * as T from "@radix-ui/react-toast";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { errorMessage } from "../../lib/api";
import { cn } from "../../lib/utils";

type Kind = "success" | "error" | "info";
interface ToastItem { id: number; kind: Kind; title: ReactNode; description?: ReactNode; duration?: number }

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function toast(t: Omit<ToastItem, "id" | "kind"> & { kind?: Kind }) {
  items = [...items.slice(-3), { kind: "info", ...t, id: ++seq }];
  notify();
}
toast.success = (title: ReactNode, description?: ReactNode) => toast({ kind: "success", title, description });
toast.error = (title: ReactNode, e?: unknown) => toast({ kind: "error", title, description: e === undefined ? undefined : errorMessage(e), duration: 7000 });
toast.info = (title: ReactNode, description?: ReactNode) => toast({ kind: "info", title, description });

function remove(id: number) {
  items = items.filter((t) => t.id !== id);
  notify();
}

const icon = { success: <CheckCircle2 className="text-ok" />, error: <AlertCircle className="text-bad" />, info: <Info className="text-blue" /> };

export function Toaster() {
  const list = useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => items,
  );
  return (
    <T.Provider swipeDirection="right" duration={4500}>
      {list.map((t) => (
        <T.Root
          key={t.id}
          duration={t.duration}
          onOpenChange={(o) => { if (!o) remove(t.id); }}
          className={cn(
            "group flex w-full items-start gap-3 rounded-md border border-line-strong bg-surface-2 p-3 pr-8 shadow-elevated data-[state=open]:animate-[toast-in_200ms_var(--mm-ease)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0",
          )}
        >
          {icon[t.kind]}
          <div className="min-w-0">
            <T.Title className="text-[13px] font-medium text-fg">{t.title}</T.Title>
            {t.description && <T.Description className="mt-0.5 break-words text-[12.5px] text-muted">{t.description}</T.Description>}
          </div>
          <T.Close className="absolute right-2 top-2 rounded-sm p-1 text-faint hover:bg-hover hover:text-fg" aria-label="Dismiss">
            <X className="size-3.5" />
          </T.Close>
        </T.Root>
      ))}
      <T.Viewport className="fixed bottom-4 right-4 z-[100] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none" />
    </T.Provider>
  );
}

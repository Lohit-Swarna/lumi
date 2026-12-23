import * as T from "@radix-ui/react-toast";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { errorMessage } from "../../lib/api";
import { cn } from "../../lib/utils";
import { Button } from "./button";

type Kind = "success" | "error" | "info";
export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
  primary?: boolean;
}
interface ToastItem {
  id: number;
  kind: Kind;
  title: ReactNode;
  description?: ReactNode;
  duration?: number;
  /** Buttons in the toast (e.g. Join / Not now). Clicking one closes the toast. */
  actions?: ToastAction[];
  /** Replaces the kind icon (e.g. the Lumi orb). */
  icon?: ReactNode;
}

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Show a toast; returns its id so it can be dismissed with `toast.dismiss(id)`. */
export function toast(t: Omit<ToastItem, "id" | "kind"> & { kind?: Kind }): number {
  const id = ++seq;
  items = [...items.slice(-3), { kind: "info", ...t, id }];
  notify();
  return id;
}
toast.success = (title: ReactNode, description?: ReactNode) => toast({ kind: "success", title, description });
toast.error = (title: ReactNode, e?: unknown) => toast({ kind: "error", title, description: e === undefined ? undefined : errorMessage(e), duration: 7000 });
toast.info = (title: ReactNode, description?: ReactNode) => toast({ kind: "info", title, description });
toast.dismiss = (id: number) => remove(id);

function remove(id: number) {
  if (!items.some((t) => t.id === id)) return;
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
          {t.icon ? <span className="-my-1 shrink-0">{t.icon}</span> : icon[t.kind]}
          <div className="min-w-0 flex-1">
            <T.Title className="text-[13px] font-medium text-fg">{t.title}</T.Title>
            {t.description && <T.Description className="mt-0.5 break-words text-[12.5px] text-muted">{t.description}</T.Description>}
            {t.actions && t.actions.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {t.actions.map((a) => (
                  <T.Action key={a.label} altText={a.label} asChild>
                    <Button size="sm" variant={a.primary ? "primary" : "outline"} onClick={() => void a.onClick()}>{a.label}</Button>
                  </T.Action>
                ))}
              </div>
            )}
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

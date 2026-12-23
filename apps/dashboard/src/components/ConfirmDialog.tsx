import { useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";
import { Input } from "./ui/input";

/** A confirmation dialog. With `typeToConfirm`, the action stays disabled until the phrase is typed. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", danger, onConfirm, typeToConfirm, children }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<unknown> | void;
  typeToConfirm?: string;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const ok = !typeToConfirm || typed.trim() === typeToConfirm;
  async function run() {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
      setTyped("");
    } catch {
      /* the caller reports the error; keep the dialog open */
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setTyped(""); }}>
      <DialogContent
        title={title}
        description={description}
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant={danger ? "danger" : "primary"} loading={busy} disabled={!ok} onClick={run}>{confirmLabel}</Button>
          </>
        }
      >
        {children}
        {typeToConfirm && (
          <div className="space-y-1.5 pb-1">
            <label className="block text-[12.5px] text-muted" htmlFor="confirm-phrase">
              Type <span className="font-mono text-fg">{typeToConfirm}</span> to confirm
            </label>
            <Input id="confirm-phrase" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false}
              onKeyDown={(e) => { if (e.key === "Enter" && ok) void run(); }} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

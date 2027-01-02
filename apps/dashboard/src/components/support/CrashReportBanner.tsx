import { Bug, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { crashChanged, CRASH_CHANGED_EVENT, support, type CrashList } from "../../lib/support";
import { Button } from "../ui/button";
import { toast } from "../ui/toast";
import { CrashReportDialog } from "./CrashReportDialog";

const POLL_MS = 60_000;

/**
 * After a crash: asks once whether the person wants to see crash reports (off until they say yes), then
 * offers each new report. Saying no deletes the saved reports and Lumi keeps none from then on.
 * Servers without /api/support (older engines, demo mode) never show it.
 */
export function CrashReportBanner() {
  const [list, setList] = useState<CrashList | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    support.crashReports().then(setList).catch(() => setList(null));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    window.addEventListener(CRASH_CHANGED_EVENT, load);
    return () => {
      clearInterval(t);
      window.removeEventListener(CRASH_CHANGED_EVENT, load);
    };
  }, [load]);

  const newest = list?.reports.find((r) => r.state === "new");

  async function answer(yes: boolean) {
    setBusy(true);
    try {
      await support.setPreference(yes ? "on" : "off");
      if (yes && newest) setOpen(newest.id);
      if (!yes) toast.info("No crash reports", "Lumi deleted the report and won't keep any. You can change this on the Help page.");
      crashChanged();
    } catch (e) {
      toast.error("Couldn't save your answer", e);
    } finally {
      setBusy(false);
    }
  }

  async function later() {
    if (!newest) return;
    try {
      await support.setCrashState(newest.id, "kept");
      crashChanged();
    } catch {
      /* ignore */
    }
  }

  const dialog = <CrashReportDialog id={open} open={open !== null} onOpenChange={(o) => !o && setOpen(null)} />;
  if (!list || !newest || !(list.ask || list.offer)) return dialog;

  return (
    <>
      <section aria-label="Crash report" className="border-b border-line bg-surface-1">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-8">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-sm border border-line bg-surface-2 text-muted"><Bug className="size-4" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">{list.ask ? "Lumi closed unexpectedly. Want to help fix it?" : "Lumi saved a crash report"}</div>
            <p className="text-[12px] leading-relaxed text-muted">
              {list.ask
                ? "Lumi saved a short report on this computer: its version, your system type and where in Lumi's code it broke. Never anything from your meetings. You see every report before it goes anywhere, and you send it yourself."
                : "You can look at it and post it for the developer, or leave it for later."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {list.ask ? (
              <>
                <Button variant="ghost" disabled={busy} onClick={() => void answer(false)}>No thanks</Button>
                <Button variant="primary" disabled={busy} onClick={() => void answer(true)}>Yes, show me</Button>
              </>
            ) : (
              <>
                <Button variant="primary" onClick={() => setOpen(newest.id)}>Look at it</Button>
                <button type="button" onClick={() => void later()} className="rounded-sm p-1.5 text-faint hover:bg-hover hover:text-fg" aria-label="Not now"><X className="size-4" /></button>
              </>
            )}
          </div>
        </div>
      </section>
      {dialog}
    </>
  );
}

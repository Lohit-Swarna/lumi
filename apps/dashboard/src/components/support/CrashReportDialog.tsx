import { Check, Copy, ExternalLink, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { crashChanged, support, type CrashDetail } from "../../lib/support";
import { copyText } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { toast } from "../ui/toast";

/**
 * One crash report, shown in full before anything leaves the computer. "Report on GitHub" opens GitHub's
 * new-issue page with this text filled in; the person submits it there themselves.
 */
export function CrashReportDialog({ id, open, onOpenChange }: { id: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [detail, setDetail] = useState<CrashDetail | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !id) return;
    let live = true;
    setDetail(null);
    setError(null);
    support.crashReport(id).then((d) => live && setDetail(d)).catch(() => live && setError("This report is no longer on this computer."));
    return () => {
      live = false;
    };
  }, [id, open]);

  async function copy() {
    if (detail && (await copyText(detail.text))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

  async function report() {
    if (!detail) return;
    if (!detail.issue_has_everything) await copyText(detail.text);
    window.open(detail.issue_url, "_blank", "noopener,noreferrer");
    try {
      await support.setCrashState(detail.report.id, "sent");
    } catch {
      /* the link still opened; marking it only hides the reminder */
    }
    crashChanged();
    onOpenChange(false);
  }

  async function remove() {
    if (!detail) return;
    try {
      await support.deleteCrashReport(detail.report.id);
      toast.success("Crash report deleted");
      crashChanged();
      onOpenChange(false);
    } catch (e) {
      toast.error("Couldn't delete the report", e);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-xl"
        title="Crash report"
        description="This is everything in the report. It stays on this computer unless you post it."
        footer={
          detail && (
            <>
              <Button variant="danger-ghost" icon={<Trash2 />} onClick={() => void remove()} className="mr-auto">Delete</Button>
              <Button variant="outline" icon={copied ? <Check /> : <Copy />} onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
              <Button variant="primary" icon={<ExternalLink />} onClick={() => void report()}>Report on GitHub</Button>
            </>
          )
        }
      >
        {error ? (
          <p className="text-[13px] text-muted">{error}</p>
        ) : !detail ? (
          <div className="h-40 animate-pulse rounded-sm bg-surface-2" aria-busy="true" />
        ) : (
          <div className="space-y-3">
            <pre aria-label="Report text" className="scroll-thin max-h-[42vh] overflow-auto whitespace-pre-wrap break-words rounded-sm border border-line bg-surface-2 px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-fg">{detail.text}</pre>
            <p className="text-[12px] leading-relaxed text-muted">
              Report on GitHub opens a new issue with this text filled in. You can read it and change it there, and nothing is posted until you press Submit. GitHub issues are public and need a GitHub account. No account? Press Copy and email it instead.
              {!detail.issue_has_everything && " This report is long, so the link holds a shorter version and the full text is copied for you to paste."}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useState } from "react";
import { FileText, Globe, Send, StickyNote } from "lucide-react";
import { Button, Spinner } from "../ui/components";
import { approvalChoices, approvalText, secondsLeft } from "../shared/approvals";
import { approvalDeadline, type PendingApproval } from "../shared/feed";
import { sendToWorker } from "../shared/messages";
import type { ApprovalDecision } from "../shared/types";

const TOOL_ICON = { web_search: Globe, create_doc: FileText, create_board: StickyNote, share_recap: Send } as const;

/** "Priya asked: "...". Can I search the web for this?" (or start a doc / whiteboard, share a recap) with the four answers of the contract. */
export function ApprovalCard({ approval, now, more }: { approval: PendingApproval; now: number; more: number }) {
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);
  const [err, setErr] = useState("");
  const t = approvalText(approval);
  const Icon = TOOL_ICON[(approval.tool ?? "web_search") as keyof typeof TOOL_ICON] ?? Globe;
  const left = secondsLeft(approvalDeadline(approval), now);

  async function answer(decision: ApprovalDecision) {
    setBusy(decision);
    setErr("");
    const reply = await sendToWorker({ target: "sw", kind: "session/toolApproval", approvalId: approval.id, decision }).catch((e: Error) => ({
      ok: false,
      error: e.message,
    }));
    setBusy(null);
    if (!reply?.ok) setErr(reply?.error ?? "Could not send your answer");
  }

  return (
    <section role="alertdialog" aria-label={`${t.label}: needs your OK`} className="mm-fade-in rounded-md border border-violet/40 bg-surface-1 px-3 py-2.5 mm-shadow">
      <div className="flex items-center justify-between gap-2 text-[11px] text-faint">
        <span className="inline-flex items-center gap-1.5 font-medium uppercase tracking-[0.06em] text-violet">
          <Icon size={12} strokeWidth={1.75} /> {t.label}
        </span>
        {left > 0 && <span className="font-mono tabular-nums">{left}s</span>}
      </div>
      <p className="mt-1.5 text-[12.5px] leading-[1.5] text-muted">
        {t.lead}
        {t.quote && <span className="text-fg" data-meeting-content> &ldquo;{t.quote}&rdquo;.</span>}
      </p>
      <p className="mt-0.5 text-[13px] font-medium text-fg">{t.ask}</p>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {approvalChoices(approval.tool).map((c, i) => (
          <Button
            key={c.decision}
            size="sm"
            variant={i === 0 ? "primary" : c.decision === "deny" ? "ghost" : "secondary"}
            title={c.hint}
            disabled={busy !== null}
            onClick={() => void answer(c.decision)}
          >
            {busy === c.decision && <Spinner size={11} />}
            {c.label}
          </Button>
        ))}
      </div>
      {more > 0 && <div className="mt-1.5 text-[11px] text-faint">{more} more waiting</div>}
      {err && <div className="mt-1.5 text-[11.5px] text-bad">{err}</div>}
    </section>
  );
}

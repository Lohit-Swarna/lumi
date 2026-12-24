import { FileText, Globe, Search, Send, StickyNote } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useNow } from "../hooks/useNow";
import { clock } from "../lib/format";
import { approvalTool } from "../lib/notices";
import type { ToolApproval, ToolGrant } from "../lib/types";
import { Button } from "./ui/button";
import { toast } from "./ui/toast";

export const DECISIONS: { value: ToolGrant; label: string; done: string }[] = [
  { value: "once", label: "Allow once", done: "Lumi will search the web for this question." },
  { value: "meeting", label: "Allow for this meeting", done: "Lumi can search the web for the rest of this meeting." },
  { value: "always", label: "Always allow", done: "Lumi can search the web from now on. You can change this in Settings." },
  { value: "deny", label: "Don't search", done: "Lumi will answer without the web." },
];

/** The four answers worded for a tool other than web search. */
export function decisionsFor(tool: string | undefined): { value: ToolGrant; label: string; done: string }[] {
  if (!tool || tool === "web_search") return DECISIONS;
  const thing = { create_doc: "start docs", create_board: "start whiteboards", share_recap: "share recaps" }[tool] ?? "do this";
  return [
    { value: "once", label: "Allow once", done: "Lumi goes ahead this time." },
    { value: "meeting", label: "Allow for this meeting", done: `Lumi can ${thing} for the rest of this meeting.` },
    { value: "always", label: "Always allow", done: `Lumi can ${thing} from now on.` },
    { value: "deny", label: "Don't", done: "Lumi won't do it this time." },
  ];
}

const TOOL_ICON: Record<string, typeof Globe> = { web_search: Globe, create_doc: FileText, create_board: StickyNote, share_recap: Send };

/** Seconds left until `expires_at` (0 when it has passed or can't be read). */
export function secondsLeft(expiresAt: string, now = Date.now()): number {
  const t = Date.parse(expiresAt);
  return Number.isFinite(t) ? Math.max(0, Math.ceil((t - now) / 1000)) : 0;
}

/**
 * "Lumi wants to search the web" card: who asked, the question, four answers and a countdown to `expires_at`.
 * When the countdown runs out Lumi answers without the web, and `onExpired` lets the parent drop the card.
 */
export function ToolApprovalCard({ approval, onDecide, onExpired, meetingTitle, meetingLink }: {
  approval: ToolApproval;
  onDecide: (decision: ToolGrant) => Promise<void>;
  onExpired?: () => void;
  /** Shown when the card is not on its meeting's page. */
  meetingTitle?: string;
  meetingLink?: string;
}) {
  const now = useNow(1000);
  const kind = approvalTool(approval.tool);
  const choices = decisionsFor(approval.tool);
  const [busy, setBusy] = useState<ToolGrant | "">("");
  const left = secondsLeft(approval.expires_at, now);
  const [total] = useState(() => Math.max(left, 1));
  const expired = Number.isFinite(Date.parse(approval.expires_at)) && left === 0;

  useEffect(() => {
    if (expired) onExpired?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expired]);

  async function decide(d: ToolGrant) {
    setBusy(d);
    try {
      await onDecide(d);
      toast.success(d === "deny" ? kind.denied : kind.allowed, choices.find((x) => x.value === d)?.done);
    } catch (e) {
      toast.error("Couldn't send your answer", e);
    } finally {
      setBusy("");
    }
  }

  const headingId = `approval-${approval.id}`;
  const web = !approval.tool || approval.tool === "web_search";
  const Icon = TOOL_ICON[approval.tool || "web_search"] ?? Globe;
  const pct = Math.round((left / total) * 100);
  return (
    <motion.section
      layout
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginBottom: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      aria-labelledby={headingId}
      className="overflow-hidden rounded-md border border-blue/40 bg-surface-1 shadow-[0_0_0_3px_var(--mm-blue-soft)]"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <Icon className="size-3.5 text-blue" aria-hidden />
        <h3 id={headingId} className="text-[12px] font-medium text-blue">Lumi {kind.title}</h3>
        {meetingTitle && (
          <span className="truncate text-[12px] text-muted">
            in {meetingLink ? <Link to={meetingLink} className="text-fg hover:underline">{meetingTitle}</Link> : meetingTitle}
          </span>
        )}
        <span className="ml-auto text-[11.5px] tabular-nums text-muted" aria-label={`${left} seconds left to answer`}>
          {expired ? "Time's up" : `${clock(left)} left`}
        </span>
      </div>
      <div className="h-0.5 bg-surface-3" aria-hidden>
        <div className="h-full bg-blue transition-[width] duration-1000 ease-linear" style={{ width: `${pct}%` }} />
      </div>
      <div className="px-4 py-3">
        <div className="text-[12px] text-muted">{approval.asker || "Someone"} {web ? "asked" : "asked for it"}</div>
        {approval.question && <p className="mt-0.5 text-[13.5px] font-medium text-fg">{approval.question}</p>}
        {!web && <p className="mt-1 text-[12.5px] text-fg">{kind.ask}</p>}
        {approval.query && approval.query !== approval.question && (
          <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-[5px] bg-surface-2 px-2 py-0.5 text-[12px] text-muted">
            <Search className="size-3" aria-hidden />It would search for “{approval.query}”
          </p>
        )}
        <p className="mt-2 text-[12px] text-muted">
          {web
            ? expired ? "Lumi answered without searching." : "If you don't answer in time, Lumi answers without the web and says so."
            : expired ? "Time ran out, so Lumi didn't do it." : "If you don't answer in time, Lumi doesn't do it."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-2/50 px-4 py-2.5" role="group" aria-label="Your answer">
        {choices.map((d, i) => (
          <Button
            key={d.value}
            size="sm"
            variant={i === 0 ? "primary" : d.value === "deny" ? "ghost" : "outline"}
            className={d.value === "deny" ? "ml-auto" : undefined}
            loading={busy === d.value}
            disabled={!!busy || expired}
            onClick={() => void decide(d.value)}
          >
            {d.label}
          </Button>
        ))}
      </div>
    </motion.section>
  );
}

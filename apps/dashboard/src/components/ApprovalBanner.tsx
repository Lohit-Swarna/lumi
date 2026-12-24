import { Globe } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useMeetings } from "../hooks/useMeetings";
import { useNow } from "../hooks/useNow";
import { stillPending, useToolApprovals } from "../hooks/useToolApprovals";
import { meetingTitle } from "../lib/format";
import { approvalTool } from "../lib/notices";
import { buttonVariants } from "./ui/button";

/**
 * A slim notice at the top of every page while Lumi waits for an OK to search the web. Hidden on the
 * meeting's own page, where the full card is shown.
 */
export function ApprovalBanner() {
  const { pending } = useToolApprovals();
  const { meetings } = useMeetings();
  const loc = useLocation();
  const now = useNow(5000, pending.length > 0);
  const here = loc.pathname.match(/^\/meetings\/([^/]+)$/)?.[1];
  const shown = stillPending(pending, now).filter((a) => a.meeting_id !== here);
  if (!shown.length) return null;
  const a = shown[0];
  const m = meetings?.find((x) => x.id === a.meeting_id);
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-blue/30 bg-blue-soft px-4 py-2 text-[12.5px] sm:px-8">
      <Globe className="size-3.5 shrink-0 text-blue" aria-hidden />
      <span className="min-w-0 flex-1 text-fg">
        Lumi {approvalTool(a.tool).title.replace(/^wants to /, "is waiting for your OK to ")}{m ? <> in <span className="font-medium">{meetingTitle(m)}</span></> : null}
        {shown.length > 1 && <span className="text-muted"> · {shown.length - 1} more waiting</span>}
      </span>
      <Link to={`/meetings/${a.meeting_id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Review</Link>
    </div>
  );
}

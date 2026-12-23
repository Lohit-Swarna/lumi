import { ArrowUpRight, BellRing, Calendar, Camera, Hash, Laptop, Phone, Puzzle, Users, Video, Webcam } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useCompanion } from "../hooks/useCompanion";
import { useNow } from "../hooks/useNow";
import { appLabel, detectionOutcome, isPending } from "../lib/companion";
import { relative } from "../lib/format";
import type { Detection, DetectionAction } from "../lib/types";
import { Mascot } from "./Logo";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardHeader } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { Skeleton } from "./ui/skeleton";
import { toast } from "./ui/toast";

const APP_ICON: Record<string, typeof Laptop> = { google_meet: Video, teams: Users, zoom: Camera, webex: Webcam, slack: Hash };

const SOURCE: Record<string, { label: string; icon: typeof Laptop }> = {
  desktop: { label: "Noticed on this computer", icon: Laptop },
  extension: { label: "Reported by the Chrome extension", icon: Puzzle },
  calendar: { label: "From your calendar", icon: Calendar },
};

function DetectionRow({ d, now }: { d: Detection; now: number }) {
  const { respond } = useCompanion();
  const [busy, setBusy] = useState<DetectionAction | null>(null);
  const pending = isPending(d, now);
  const out = detectionOutcome(d, now);
  const src = SOURCE[d.source ?? ""];
  const SrcIcon = src?.icon;
  const AppIcon = APP_ICON[d.app] ?? Phone;
  async function answer(action: DetectionAction) {
    setBusy(action);
    try {
      const r = await respond(d, action);
      if (action === "join") toast.success(`Lumi is joining${d.title ? ` “${d.title}”` : ""}`, r.meeting ? "It shows up under Live meetings in a moment." : undefined);
    } catch (e) {
      toast.error(action === "join" ? "Lumi couldn't join" : "Couldn't send your answer", e);
    } finally {
      setBusy(null);
    }
  }
  return (
    <li className={pending ? "bg-violet-soft/60 px-4 py-3" : "px-4 py-3"}>
      <div className="flex items-start gap-3">
        {pending ? (
          <Mascot state="asking" className="mt-0.5 size-8" />
        ) : (
          <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-sm border border-line bg-surface-2 text-muted [&_svg]:size-4" aria-hidden>
            <AppIcon />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13px] font-medium text-fg">{d.title || appLabel(d.app)}</span>
            <Badge tone={out.tone} className="ml-auto">{out.label}</Badge>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted">
            <span>{appLabel(d.app)}</span>
            {d.created_at && <span className="tabular-nums">· {relative(d.created_at, now)}</span>}
            {SrcIcon && <span className="inline-flex items-center gap-1" title={src.label}>· <SrcIcon className="size-3" aria-hidden /><span className="sr-only">{src.label}</span></span>}
            {d.reason && <span className="truncate">· {d.reason}</span>}
          </div>
          {pending && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="mr-1 text-[12.5px] text-fg">Hey, can I join in?</span>
              <Button size="sm" variant="primary" loading={busy === "join"} disabled={!!busy} onClick={() => answer("join")}>Join</Button>
              <Button size="sm" variant="outline" loading={busy === "decline"} disabled={!!busy} onClick={() => answer("decline")}>Not now</Button>
            </div>
          )}
          {d.meeting_id && d.status === "joined" && (
            <Link to={`/meetings/${d.meeting_id}`} className="mt-1 inline-flex items-center gap-1 text-[12px] text-violet hover:underline">Open meeting<ArrowUpRight className="size-3" /></Link>
          )}
        </div>
      </div>
    </li>
  );
}

/** Overview card: meetings Lumi noticed recently, with Join / Not now for the ones still waiting. */
export function DetectionsCard() {
  const { detections } = useCompanion();
  const now = useNow(15000);
  const list = detections.data ?? [];
  const pending = list.filter((d) => isPending(d, now)).length;
  if (detections.unsupported) return null;
  return (
    <Card>
      <CardHeader
        title="Detections"
        description="Calls Lumi noticed, and what it did"
        icon={<BellRing />}
        actions={pending > 0 && <Badge tone="violet">{pending} waiting</Badge>}
      />
      {detections.loading ? (
        <div className="space-y-2 px-4 pb-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
      ) : list.length === 0 ? (
        <EmptyState compact icon={<BellRing />} title="Nothing noticed yet">
          When a call starts, Lumi notices it and asks before joining. Change that in <Link className="text-violet hover:underline" to="/settings#joining">Settings › Joining</Link>.
        </EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line">
            {list.slice(0, 5).map((d) => <DetectionRow key={d.id} d={d} now={now} />)}
          </ul>
          <div className="border-t border-line px-4 py-2.5 text-[11.5px] leading-relaxed text-faint">
            Listening on this computer needs the Lumi desktop app, or the Chrome extension for Google Meet. <Link className="text-muted hover:text-fg hover:underline" to="/settings#joining">Joining settings</Link>
          </div>
        </>
      )}
    </Card>
  );
}

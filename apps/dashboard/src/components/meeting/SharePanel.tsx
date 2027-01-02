import { ClipboardCopy, Download, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import type { MeetingPage } from "../../lib/exporters";
import { ExportMenu } from "../ExportMenu";
import { Button } from "../ui/button";
import { Card, CardHeader } from "../ui/card";
import { EmailRecapButton } from "./EmailRecap";

/**
 * "Share": every way to get this meeting's notes out, in one place on the meeting page.
 *
 * Integrations (Slack, Notion, Google Docs, task tools, sending to a team) add their buttons through
 * `targets`: they appear in the row under the recap buttons, marked with data-share-targets.
 */
export function SharePanel({ meetingId, name, page, live, busy, onCopy, onShareInCall, targets }: {
  meetingId: string;
  name: string;
  page: () => MeetingPage;
  live: boolean;
  busy: "" | "copy" | "share";
  onCopy: () => void;
  onShareInCall?: () => void;
  targets?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader title="Share" description="Send the notes and action items to others" icon={<Share2 />} />
      <div className="space-y-2 px-4 pb-4">
        <div className="flex flex-wrap gap-2">
          <EmailRecapButton meetingId={meetingId} />
          <Button variant="outline" icon={<ClipboardCopy />} loading={busy === "copy"} disabled={!!busy} onClick={onCopy}>Copy recap</Button>
          <ExportMenu id={meetingId} name={name} page={page} trigger={<Button variant="outline" icon={<Download />}>Download</Button>} />
        </div>
        {live && onShareInCall && (
          <Button variant="outline" className="w-full" icon={<Share2 />} loading={busy === "share"} disabled={!!busy} onClick={onShareInCall}>Share recap in the call</Button>
        )}
        <div data-share-targets className="flex flex-wrap gap-2 empty:hidden">{targets}</div>
      </div>
    </Card>
  );
}

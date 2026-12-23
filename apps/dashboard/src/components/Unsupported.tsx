import { PlugZap } from "lucide-react";
import { EmptyState } from "./ui/empty-state";

/** Shown when the connected backend predates an endpoint. */
export function Unsupported({ endpoint, what }: { endpoint: string; what: string }) {
  return (
    <EmptyState icon={<PlugZap />} title={`${what} is not available on this server yet`}>
      The connected MeetMind backend does not expose <code className="rounded bg-surface-3 px-1 text-[11.5px]">{endpoint}</code>. Update the
      server to the latest version, or open the dashboard with <code className="rounded bg-surface-3 px-1 text-[11.5px]">?demo=1</code> to preview this page with sample data.
    </EmptyState>
  );
}

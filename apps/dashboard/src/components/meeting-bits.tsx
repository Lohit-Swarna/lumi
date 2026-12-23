import { FlaskConical, Laptop, Link2, MonitorSmartphone, Puzzle, Users, Video } from "lucide-react";
import { initials, platformLabel, speakerHue } from "../lib/format";
import type { MeetingMode, MeetingStatus } from "../lib/types";
import { cn } from "../lib/utils";
import { Badge, Dot, type Tone } from "./ui/badge";

const STATUS: Record<MeetingStatus, [string, Tone]> = {
  pending: ["Queued", "neutral"],
  launching: ["Starting", "blue"],
  joining: ["Joining", "blue"],
  waiting_admission: ["In lobby", "amber"],
  in_meeting: ["Live", "green"],
  ending: ["Wrapping up", "violet"],
  ended: ["Ended", "neutral"],
  failed: ["Failed", "red"],
};

export const statusLabel = (s: MeetingStatus) => STATUS[s]?.[0] ?? s;

export function StatusBadge({ status, className }: { status: MeetingStatus; className?: string }) {
  const [label, tone] = STATUS[status] ?? [status, "neutral" as Tone];
  const animated = status === "in_meeting" || status === "joining" || status === "launching" || status === "waiting_admission";
  return (
    <Badge tone={tone} className={className}>
      <Dot tone={tone === "neutral" ? "neutral" : tone} pulse={animated} />
      {label}
    </Badge>
  );
}

export function ModeBadge({ mode }: { mode?: MeetingMode }) {
  if (mode === "extension")
    return (
      <Badge tone="blue" title="Runs in the Chrome extension, inside your own browser session">
        <Puzzle />Extension
      </Badge>
    );
  if (mode === "local")
    return (
      <Badge tone="violet" title="Lumi listens on this computer; nobody new appears in the call">
        <Laptop />This computer
      </Badge>
    );
  return (
    <Badge title="Lumi joined the call as a visible participant">
      <MonitorSmartphone />Participant
    </Badge>
  );
}

export function PlatformIcon({ platform, className }: { platform: string; className?: string }) {
  const Icon = platform.startsWith("mock") ? FlaskConical : platform === "teams" ? Users : platform === "google_meet" ? Video : Link2;
  return (
    <span title={platformLabel(platform)} className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-sm border border-line bg-surface-2 text-muted [&_svg]:size-4", className)}>
      <Icon aria-hidden />
      <span className="sr-only">{platformLabel(platform)}</span>
    </span>
  );
}

export function Avatar({ name, className, assistant }: { name: string; className?: string; assistant?: boolean }) {
  const hue = speakerHue(name);
  return (
    <span
      aria-hidden
      className={cn("inline-flex size-7 shrink-0 select-none items-center justify-center rounded-full text-[11px] font-semibold", className)}
      style={
        assistant
          ? { background: "var(--mm-violet-soft)", color: "var(--mm-violet)", boxShadow: "inset 0 0 0 1px color-mix(in oklab, var(--mm-violet) 35%, transparent)" }
          : { background: `color-mix(in oklab, hsl(${hue} 60% 60%) 16%, transparent)`, color: `color-mix(in oklab, hsl(${hue} 70% 72%) 85%, var(--mm-text))` }
      }
    >
      {assistant ? "AI" : initials(name)}
    </span>
  );
}

/** Speaker name colour, consistent with the avatar. */
export function speakerColor(name: string): string {
  return `color-mix(in oklab, hsl(${speakerHue(name)} 65% 70%) 70%, var(--mm-text))`;
}

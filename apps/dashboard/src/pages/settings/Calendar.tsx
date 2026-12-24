import { CalendarDays, RefreshCw, UserRoundX } from "lucide-react";
import { useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Segmented } from "../../components/ui/segmented";
import { Skeleton } from "../../components/ui/skeleton";
import { toast } from "../../components/ui/toast";
import { useApi } from "../../hooks/useApi";
import { api } from "../../lib/api";
import { appLabel } from "../../lib/companion";
import type { CalendarEvent, CalendarStatus, EventChoice } from "../../lib/types";

export const EVENT_CHOICES: { value: EventChoice; label: string }[] = [
  { value: "auto", label: "Ask me" },
  { value: "join", label: "Join automatically" },
  { value: "skip", label: "Skip" },
];

/** The event list in GET /api/companion/calendar (`upcoming`, or `events` when a server sends the list there). */
export function upcomingEvents(r: CalendarStatus | CalendarEvent[] | undefined): CalendarEvent[] {
  if (!r) return [];
  const list = Array.isArray(r) ? r : Array.isArray(r.upcoming) ? r.upcoming : Array.isArray(r.events) ? r.events : [];
  return list.filter((e) => e && e.key).sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));
}

function startLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today, ${time}`;
  if (d.toDateString() === new Date(now.getTime() + 86_400_000).toDateString()) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}

/**
 * Settings > Upcoming meetings: the next events from the user's calendars, each with a choice of what Lumi
 * does (PUT /api/companion/calendar/events/{key}). Saved right away, like pausing.
 */
export function CalendarSettings({ staysOut }: { staysOut?: boolean }) {
  const cal = useApi(() => api.calendar(), []);
  const [busy, setBusy] = useState<string>("");
  const events = upcomingEvents(cal.data);

  async function choose(ev: CalendarEvent, lumi: EventChoice) {
    const before = ev.lumi ?? "auto";
    if (before === lumi) return;
    const patch = (v: EventChoice) =>
      cal.setData((d) => {
        if (!d) return d;
        const map = (l: CalendarEvent[]) => l.map((x) => (x.key === ev.key ? { ...x, lumi: v } : x));
        return { ...d, ...(Array.isArray(d.upcoming) ? { upcoming: map(d.upcoming) } : {}), ...(Array.isArray(d.events) ? { events: map(d.events) } : {}) };
      });
    patch(lumi);
    setBusy(ev.key);
    try {
      await api.setEventChoice(ev.key, lumi);
    } catch (e) {
      patch(before);
      toast.error("Couldn't save your choice", e);
    } finally {
      setBusy("");
    }
  }

  if (cal.loading) return <div className="space-y-2"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>;
  if (cal.unsupported) return <p className="text-[12.5px] text-muted">This server can't list calendar events yet.</p>;
  if (cal.error)
    return (
      <div className="flex items-center gap-3 text-[12.5px] text-muted">
        Couldn't read your calendar.
        <Button size="sm" variant="outline" icon={<RefreshCw />} onClick={() => void cal.reload()}>Try again</Button>
      </div>
    );
  if (!events.length)
    return (
      <p className="flex items-center gap-2 text-[12.5px] text-muted">
        <CalendarDays className="size-4 text-faint" aria-hidden />
        {cal.data && !Array.isArray(cal.data) && cal.data.calendars?.length ? "No upcoming meetings on your calendars." : "No upcoming meetings. Add a calendar link under Joining to see them here."}
      </p>
    );

  return (
    <ul className="divide-y divide-line rounded-sm border border-line" aria-label="Upcoming meetings">
      {events.map((ev) => (
        <li key={ev.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-[13px] font-medium text-fg">{ev.title || "Untitled meeting"}</span>
              {ev.has_guests && <Badge tone="amber" title={ev.attendees?.length ? ev.attendees.join(", ") : undefined}><UserRoundX />Outside guests</Badge>}
            </div>
            <div className="mt-0.5 text-[12px] text-muted">
              {startLabel(ev.start)}
              {ev.app && ev.app !== "other" ? ` · ${appLabel(ev.app)}` : ""}
              {ev.attendees?.length ? ` · ${ev.attendees.length} invited` : ""}
              {ev.has_guests && staysOut ? " · Lumi stays out (outside guests)" : ""}
            </div>
          </div>
          <Segmented
            size="sm"
            aria-label={`${ev.title || "Meeting"}: what Lumi does`}
            value={ev.lumi ?? "auto"}
            onChange={(v) => busy !== ev.key && void choose(ev, v)}
            options={EVENT_CHOICES}
          />
        </li>
      ))}
    </ul>
  );
}

import { CalendarCheck2, CalendarX2, Clock, DoorOpen, LogOut, UserRound } from "lucide-react";
import { Avatar } from "../../components/meeting-bits";
import { Segmented } from "../../components/ui/segmented";
import { SwitchRow } from "../../components/ui/switch";
import { Skeleton } from "../../components/ui/skeleton";
import { useApi } from "../../hooks/useApi";
import { api } from "../../lib/api";
import { relative } from "../../lib/format";
import type { AccountStatus, BotSettings } from "../../lib/types";

export const PROVIDER_LABEL: Record<string, string> = { google: "Google", github: "GitHub", microsoft: "Microsoft", claude: "Claude" };

/** One line about the calendar connection, in plain words. */
export function calendarLine(s: AccountStatus): string {
  const c = s.calendar;
  if (!s.account) return "";
  if (s.account.provider === "claude" && !c?.connected) return "Claude accounts don't share a calendar. Add calendar links under Upcoming meetings.";
  if (c?.error) return "Lumi couldn't read your calendar last time. It tries again by itself.";
  if (c?.connected) return c.last_sync ? `Calendar connected · checked ${relative(c.last_sync)}` : "Calendar connected";
  return "Calendar not connected. You can connect it in the Lumi app.";
}

/** Settings > Account: who is signed in (GET /api/account). Signing in and out happens in the Lumi app. */
export function AccountSummary() {
  const st = useApi(() => api.account());
  if (st.loading) return <Skeleton className="h-16" />;
  if (st.unsupported || st.error)
    return <p className="text-[12.5px] text-muted">The account isn't shown here in this version of Lumi. You can see it in the Lumi app.</p>;
  const s = st.data!;
  const a = s.account;
  return (
    <div className="space-y-3">
      {a ? (
        <div className="flex items-center gap-3 rounded-sm border border-line px-3 py-3" aria-label="Signed in account">
          {a.picture ? <img src={a.picture} alt="" className="size-9 rounded-full" referrerPolicy="no-referrer" /> : <Avatar name={a.name || a.email} className="size-9 text-[12px]" />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-medium">{a.name || a.email}</div>
            <div className="truncate text-[12px] text-muted">{a.email}{PROVIDER_LABEL[a.provider] ? ` · ${PROVIDER_LABEL[a.provider]} account` : ""}</div>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-sm border border-dashed border-line-strong px-3 py-3 text-[12.5px] text-muted">
          <UserRound className="size-4" aria-hidden />Not signed in. Open the Lumi app to sign in with Google, GitHub, Microsoft or Claude.
        </div>
      )}
      {a && (
        <p className="flex items-center gap-2 text-[12.5px] text-muted">
          {s.calendar?.connected ? <CalendarCheck2 className="size-3.5 text-ok" aria-hidden /> : <CalendarX2 className="size-3.5" aria-hidden />}
          {calendarLine(s)}
        </p>
      )}
      <p className="flex items-center gap-2 text-[12px] text-faint"><LogOut className="size-3.5" aria-hidden />Sign-in, switching accounts and signing out are managed in the Lumi app.</p>
    </div>
  );
}

const minutes = (s: number) => (s < 60 ? `${s} s` : s % 60 === 0 ? `${s / 60} min` : `${Math.floor(s / 60)} min ${s % 60} s`);

/** Settings > In calls: how long Lumi waits, stays and when it leaves (settings.bot), in plain words. */
export function CallSettings({ bot, set, disabled }: { bot: BotSettings; set: (path: string, value: unknown) => void; disabled?: boolean }) {
  const rows: { key: keyof BotSettings; icon: typeof Clock; title: string; hint: string; options: number[]; label: (v: number) => string }[] = [
    { key: "admission_timeout_s", icon: DoorOpen, title: "Wait to be let in for up to", hint: "If nobody lets Lumi in from the waiting room by then, it gives up and tells you.", options: [120, 300, 600, 900, 1800], label: minutes },
    { key: "alone_timeout_s", icon: UserRound, title: "Leave when everyone else has left, after", hint: "Lumi leaves a call where it's the only one left.", options: [30, 60, 120, 300, 600], label: minutes },
    { key: "max_duration_h", icon: Clock, title: "Stay in a call at most", hint: "Lumi leaves long calls after this, even if people are still talking.", options: [1, 2, 4, 8, 12], label: (h) => `${h} h` },
  ];
  return (
    <div className="divide-y divide-line rounded-sm border border-line">
      {rows.map((r) => {
        const value = Number(bot[r.key]);
        const options = [...new Set([...r.options, value])].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
        const Icon = r.icon;
        return (
          <div key={r.key} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13px] font-medium text-fg"><Icon className="size-3.5 text-muted" aria-hidden />{r.title}</div>
              <div className="mt-0.5 text-[12px] text-muted">{r.hint}</div>
            </div>
            <Segmented
              size="sm"
              aria-label={r.title}
              value={String(value)}
              onChange={(v) => !disabled && set(`bot.${r.key}`, Number(v))}
              options={options.map((v) => ({ value: String(v), label: r.label(v) }))}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Settings > Memory: remember earlier meetings with the same people (settings.memory.cross_meeting). */
export function MemorySettings({ on, set, disabled }: { on: boolean; set: (path: string, value: unknown) => void; disabled?: boolean }) {
  return (
    <div className="rounded-sm border border-line px-3 py-2">
      <SwitchRow
        label="Remember earlier meetings with the same people"
        hint="When people you met before are in the call, Lumi brings back what you decided and what is still open from your last meetings with them. Turn it off to start every meeting fresh."
        checked={on}
        onCheckedChange={(v) => set("memory.cross_meeting", v)}
        disabled={disabled}
      />
    </div>
  );
}

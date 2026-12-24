import { CalendarDays, Ear, Hand, Info, Moon, Plus, Sparkles, Trash2, UserRound, Users, Zap, BellOff, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Mascot } from "../../components/Logo";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Segmented } from "../../components/ui/segmented";
import { Select } from "../../components/ui/select";
import { SwitchRow } from "../../components/ui/switch";
import { useNow } from "../../hooks/useNow";
import { APP_POLICY_LABELS, COMPANION_APPS, isSnoozed, JOIN_POLICIES, maskIcsUrl, policyTitle, snoozeUntil, validateIcsUrl } from "../../lib/companion";
import type { AppPolicy, CompanionSettings, JoinMode, JoinPolicy } from "../../lib/types";
import { cn } from "../../lib/utils";

const EFFECT: Record<JoinPolicy, string> = {
  ask: "Asks first",
  auto: "Joins without asking",
  calendar: "Joins calendar meetings, asks for the rest",
  quiet: "Joins quietly, only takes notes",
  never: "Stays out",
};

const POLICY_ICONS: Record<JoinPolicy, LucideIcon> = { ask: Hand, auto: Zap, calendar: CalendarDays, quiet: Ear, never: BellOff };

export function RadioCard({ on, onSelect, disabled, icon: Icon, title, children, className }: { on: boolean; onSelect: () => void; disabled?: boolean; icon: LucideIcon; title: string; children: React.ReactNode; className?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onSelect}
      className={cn("flex w-full items-start gap-3 rounded-sm border p-3 text-left transition-colors disabled:opacity-60", on ? "border-violet/60 bg-violet-soft" : "border-line bg-surface-2 hover:border-line-strong", className)}>
      <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-sm border [&_svg]:size-4", on ? "border-violet/40 bg-surface-1 text-violet" : "border-line bg-surface-1 text-faint")}><Icon aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[13px] font-medium text-fg">{title}</span>
        <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">{children}</span>
      </span>
      <span className={cn("mt-1 flex size-3.5 shrink-0 items-center justify-center rounded-full border", on ? "border-violet bg-violet" : "border-line-strong")} aria-hidden>{on && <span className="size-1.5 rounded-full bg-bg" />}</span>
    </button>
  );
}

export function Sub({ title, description, children }: { title: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-2.5">
      <div>
        <div className="text-[12.5px] font-medium text-fg">{title}</div>
        {description && <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{description}</p>}
      </div>
      {children}
    </div>
  );
}

function untilLabel(iso: string, now: number): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date(now);
  const tomorrow = new Date(now + 86_400_000);
  if (d.toDateString() === today.toDateString()) return `today at ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} at ${time}`;
}

/**
 * Settings > Joining: what Lumi does when it notices a meeting (settings.companion in the contract).
 * Pause / resume is saved right away (`onPause`); everything else goes through the page's Save bar.
 */
export function JoiningSettings({ c, botName, set, onPause, disabled, pausing }: {
  c: CompanionSettings;
  botName: string;
  set: (path: string, value: unknown) => void;
  onPause: (until: string | null) => void;
  disabled?: boolean;
  pausing?: boolean;
}) {
  const now = useNow(30_000);
  const [ics, setIcs] = useState("");
  const [icsError, setIcsError] = useState("");
  const paused = isSnoozed(c, now);
  const name = botName || "Lumi";

  function addIcs() {
    const r = validateIcsUrl(ics, c.calendar_ics_urls);
    if ("error" in r) return setIcsError(r.error);
    set("companion.calendar_ics_urls", [...c.calendar_ics_urls, r.url]);
    setIcs("");
    setIcsError("");
  }

  const statusText = paused
    ? `Paused until ${untilLabel(c.snooze_until!, now)}`
    : c.join_policy === "never"
      ? "Lumi won't join calls"
      : `On · ${policyTitle(c.join_policy)}`;

  return (
    <div className="space-y-7">
      <div className={cn("flex flex-wrap items-center gap-3 rounded-sm border px-3 py-2.5", paused ? "border-line bg-surface-2" : "border-violet/25 bg-violet-soft/60")} role="status" aria-live="polite">
        <Mascot state={paused ? "paused" : "idle"} className="size-9" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-fg">{statusText}</div>
          <div className="text-[12px] text-muted">{paused ? "Lumi won't notice or join any call until then." : "Need some quiet? Pause Lumi for a while."}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {paused ? (
            <Button size="sm" variant="primary" loading={pausing} disabled={disabled} onClick={() => onPause(null)}>Resume now</Button>
          ) : (
            <>
              <Button size="sm" variant="outline" icon={<Moon />} disabled={disabled || pausing} onClick={() => onPause(snoozeUntil("1h"))}>Pause for 1 hour</Button>
              <Button size="sm" variant="outline" disabled={disabled || pausing} onClick={() => onPause(snoozeUntil("tomorrow"))}>Until tomorrow</Button>
            </>
          )}
        </div>
      </div>

      <Sub title="When a meeting starts" description="Lumi notices calls in Google Meet, Teams, Zoom, Webex and Slack. Pick what it does next.">
        <div role="radiogroup" aria-label="When a meeting starts" className="space-y-2">
          {JOIN_POLICIES.map((p) => (
            <RadioCard key={p.value} on={c.join_policy === p.value} onSelect={() => set("companion.join_policy", p.value)} disabled={disabled} icon={POLICY_ICONS[p.value]} title={p.title}>
              {p.body}
            </RadioCard>
          ))}
        </div>
      </Sub>

      <Sub title="Calendars" description={<>For “Join meetings on my calendar”. Paste the private calendar link (in Google Calendar: Settings › your calendar › <span className="text-fg">Secret address in iCal format</span>; in Outlook: Settings › Calendar › Shared calendars › <span className="text-fg">Publish a calendar</span>). Lumi only reads event times, titles and meeting links.</>}>
        <div className={cn("rounded-sm border border-line", c.join_policy === "calendar" && c.calendar_ics_urls.length === 0 && "border-warn/40")}>
          {c.calendar_ics_urls.length > 0 ? (
            <ul className="divide-y divide-line">
              {c.calendar_ics_urls.map((u) => (
                <li key={u} className="flex items-center gap-2.5 px-3 py-2">
                  <CalendarDays className="size-4 shrink-0 text-faint" aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg" title={u}>{maskIcsUrl(u)}</span>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove calendar ${maskIcsUrl(u)}`} disabled={disabled} onClick={() => set("companion.calendar_ics_urls", c.calendar_ics_urls.filter((x) => x !== u))}><Trash2 /></Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-2.5 text-[12px] text-muted">{c.join_policy === "calendar" ? "No calendar yet, so every meeting gets a question first." : "No calendars added."}</p>
          )}
          <div className="flex gap-2 border-t border-line p-2">
            <Input aria-label="Calendar link" placeholder="https://calendar.example.com/…/basic.ics" value={ics} disabled={disabled} className="flex-1 font-mono text-[12px]"
              aria-invalid={!!icsError} aria-describedby={icsError ? "ics-error" : undefined}
              onChange={(e) => { setIcs(e.target.value); setIcsError(""); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addIcs(); } }} />
            <Button variant="outline" icon={<Plus />} disabled={disabled || !ics.trim()} onClick={addIcs}>Add</Button>
          </div>
        </div>
        {icsError && <p id="ics-error" role="alert" className="text-[12px] text-bad">{icsError}</p>}
      </Sub>

      <Sub title="Per app" description="Override the choice above for one app.">
        <div className="divide-y divide-line rounded-sm border border-line">
          {COMPANION_APPS.map((a) => {
            const v = (c.apps[a.id] ?? "inherit") as AppPolicy;
            return (
              <div key={a.id} className="flex items-center justify-between gap-4 px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-[13px] text-fg">{a.label}</span>
                  <span className={cn("block truncate text-[11.5px]", v === "inherit" ? "text-faint" : "text-violet")}>{EFFECT[v === "inherit" ? c.join_policy : v]}{v === "inherit" ? "" : " · override"}</span>
                </span>
                <Select size="sm" className="w-52 shrink-0" aria-label={`${a.label}: what Lumi does`} value={v} disabled={disabled} onValueChange={(x) => set(`companion.apps.${a.id}`, x)}
                  options={(Object.keys(APP_POLICY_LABELS) as AppPolicy[]).map((k) => ({ value: k, label: APP_POLICY_LABELS[k], hint: k === "inherit" ? policyTitle(c.join_policy) : undefined }))} />
              </div>
            );
          })}
        </div>
      </Sub>

      <Sub title="How Lumi joins">
        <div role="radiogroup" aria-label="How Lumi joins" className="space-y-2">
          {([
            ["auto", Sparkles, "Automatic", <>Join as a participant when it can, otherwise listen on this computer. For Google Meet and Teams links Lumi joins as “{name}” so everyone can see it; for other apps it listens here.</>],
            ["listen_local", UserRound, "Listen on this computer", <>Lumi hears the call through this computer: the other people's voices from your speakers or headset, and yours from your microphone. Nobody new appears in the call, and it works with every app. Because people can't see it, tell them Lumi is taking notes.</>],
            ["participant_bot", Users, "Join as a visible participant", <>For Google Meet and Teams: Lumi joins as its own participant called “{name}”, so everyone can see it. It needs the meeting link, the host may have to let it in, and some organisations block guests. Other apps still use “Listen on this computer”.</>],
          ] as [JoinMode, LucideIcon, string, React.ReactNode][]).map(([value, icon, title, body]) => (
            <RadioCard key={value} on={c.join_mode === value} onSelect={() => set("companion.join_mode", value)} disabled={disabled} icon={icon} title={title}>{body}</RadioCard>
          ))}
        </div>
        <p className="flex items-start gap-2 rounded-sm border border-line bg-surface-2/60 px-3 py-2 text-[12px] leading-relaxed text-muted">
          <Info className="mt-0.5 size-3.5 shrink-0 text-blue" aria-hidden />
          Make sure everyone on the call is OK with being transcribed before you add Lumi or turn on automatic joining.
        </p>
      </Sub>

      <Sub title="Asking and reminders">
        <div className="space-y-4 rounded-sm border border-line px-3 py-3">
          <SwitchRow label="Remind me to tell people" hint="Before Lumi starts listening, show a short reminder to let everyone know an AI assistant is taking notes." checked={c.remind_consent} onCheckedChange={(v) => set("companion.remind_consent", v)} disabled={disabled} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <div>
              <div className="text-[13px] font-medium text-fg">Keep the question up for</div>
              <div className="mt-0.5 text-[12px] text-muted">If you don't answer, Lumi stays out of that meeting.</div>
            </div>
            <Segmented size="sm" aria-label="Keep the question up for" value={String(c.ask_timeout_s)} onChange={(v) => !disabled && set("companion.ask_timeout_s", Number(v))}
              options={[...new Set([30, 45, 60, 120, c.ask_timeout_s])].sort((a, b) => a - b).map((s) => ({ value: String(s), label: s >= 60 ? `${s / 60} min` : `${s} s` }))} />
          </div>
        </div>
      </Sub>

      <Sub title="Desktop app" description="These two only apply in the Lumi desktop app.">
        <div className="divide-y divide-line rounded-sm border border-line px-3">
          <div className="py-2"><SwitchRow label="Show Lumi on screen" hint="The little orb at the edge of your screen. When it's hidden, Lumi still asks with a notification." checked={c.show_companion} onCheckedChange={(v) => set("companion.show_companion", v)} disabled={disabled} /></div>
          <div className="py-2"><SwitchRow label="Open Lumi when I sign in" hint="So it's there when your first meeting starts." checked={c.launch_at_login} onCheckedChange={(v) => set("companion.launch_at_login", v)} disabled={disabled} /></div>
        </div>
      </Sub>
    </div>
  );
}

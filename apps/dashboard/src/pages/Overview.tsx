import { ArrowUpRight, Clock, Gauge, Globe, MessageCircleQuestion, Radio, Video } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AnswerText } from "../components/Answer";
import { DetectionsCard } from "../components/Detections";
import { ActivityChart, Sparkline } from "../components/charts";
import { JoinMeetingForm } from "../components/JoinMeeting";
import { ModeBadge, PlatformIcon, StatusBadge } from "../components/meeting-bits";
import { Page, PageHeader } from "../components/PageHeader";
import { Badge } from "../components/ui/badge";
import { Card, CardBody, CardHeader } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Skeleton } from "../components/ui/skeleton";
import { useApi } from "../hooks/useApi";
import { useMeetings } from "../hooks/useMeetings";
import { useNow } from "../hooks/useNow";
import { api } from "../lib/api";
import { duration, isActive, meetingTitle, ms, num, platformLabel, relative } from "../lib/format";
import type { DayStat, Interaction, Meeting, Stats } from "../lib/types";
import { cn } from "../lib/utils";

function StatTile({ label, value, sub, icon, spark, loading }: { label: string; value: ReactNode; sub?: ReactNode; icon: ReactNode; spark?: ReactNode; loading?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col justify-between gap-3 bg-surface-1 p-4">
      <div className="flex items-center gap-2 text-[12px] text-muted [&_svg]:size-3.5 [&_svg]:text-faint">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          {loading ? <Skeleton className="h-7 w-16" /> : <div className="text-[24px] font-semibold leading-none tracking-[-0.02em] text-fg tabular-nums">{value}</div>}
          {sub && <div className="mt-1.5 truncate text-[11.5px] text-muted">{sub}</div>}
        </div>
        {spark}
      </div>
    </div>
  );
}

function fallbackStats(meetings: Meeting[]): Stats {
  const days: DayStat[] = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    days.push({ date, meetings: meetings.filter((m) => m.created_at.slice(0, 10) === date).length, questions: 0 });
  }
  return {
    meetings_total: meetings.length,
    meetings_live: meetings.filter((m) => isActive(m.status)).length,
    minutes_transcribed: NaN,
    questions_answered: NaN,
    searches: NaN,
    avg_answer_latency_ms: NaN,
    last_7_days: days,
  };
}

function LiveMeetings({ meetings }: { meetings: Meeting[] | undefined }) {
  const now = useNow(30000);
  const live = (meetings ?? []).filter((m) => isActive(m.status));
  return (
    <Card>
      <CardHeader title="Live meetings" icon={<Radio />} actions={live.length > 0 && <Badge tone="green">{live.length} live</Badge>} />
      {meetings === undefined ? (
        <div className="space-y-2 px-4 pb-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
      ) : live.length === 0 ? (
        <EmptyState compact icon={<Video />} title="No meetings in progress">Paste a link above and Lumi joins in a few seconds.</EmptyState>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {live.map((m) => (
            <li key={m.id}>
              <Link to={`/meetings/${m.id}`} className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-hover">
                <PlatformIcon platform={m.platform} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-fg">{meetingTitle(m)}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
                    <span>{platformLabel(m.platform)}</span>
                    {m.started_at && <span className="tabular-nums">· {duration(m.started_at, null, now)}</span>}
                    {m.status_detail && m.status !== "in_meeting" && <span className="truncate">· {m.status_detail}</span>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <ModeBadge mode={m.mode} />
                  <StatusBadge status={m.status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function RecentAnswers({ meetings }: { meetings: Meeting[] | undefined }) {
  const candidates = useMemo(() => (meetings ?? []).filter((m) => m.status !== "failed").slice(0, 5), [meetings]);
  const key = candidates.map((m) => m.id).join(",");
  const { data, loading } = useApi(
    async () => {
      const details = await Promise.allSettled(candidates.map((m) => api.meeting(m.id)));
      const out: (Interaction & { meetingTitle: string })[] = [];
      for (const r of details)
        if (r.status === "fulfilled")
          for (const it of r.value.interactions)
            if (it.status !== "dismissed" && it.status !== "suggested") out.push({ ...it, meetingTitle: meetingTitle(r.value.meeting) });
      return out.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4);
    },
    [key],
    { enabled: meetings !== undefined },
  );
  return (
    <Card className="flex flex-col">
      <CardHeader title="Recent answers" description="Questions Lumi answered, with the sources it cited" icon={<MessageCircleQuestion />} />
      {loading || meetings === undefined ? (
        <div className="space-y-3 px-4 pb-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : !data?.length ? (
        <EmptyState compact icon={<MessageCircleQuestion />} title="No answers yet">
          In a meeting, say "Hey Lumi" followed by a question, or type @Lumi in the chat.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {data.map((it) => (
            <li key={`${it.meeting_id}-${it.id}`} className="px-4 py-3.5">
              <div className="flex items-center gap-2 text-[12px] text-muted">
                <span className="truncate">{it.asked_by || "Someone"} in <Link className="text-fg hover:underline" to={`/meetings/${it.meeting_id}`}>{it.meetingTitle}</Link></span>
                <span className="ml-auto shrink-0 tabular-nums text-faint">{relative(it.created_at)} · {ms(it.latency_ms)}</span>
              </div>
              <p className="mt-1 text-[13px] font-medium text-fg">{it.question}</p>
              <div className="relative mt-1 max-h-[4.9em] overflow-hidden">
                <AnswerText answer={it.answer} sources={it.sources} className="text-[12.5px] leading-[1.6] text-muted [&_[data-kind=fact]]:text-fg/90 [&_[data-kind=fact]]:[text-decoration-line:none]" />
              </div>
              {it.sources.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {it.sources.slice(0, 3).map((s) => (
                    <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex h-6 max-w-[220px] items-center gap-1.5 rounded-[5px] border border-line bg-surface-2 px-1.5 text-[11.5px] text-muted transition-colors hover:border-line-strong hover:text-fg">
                      <span className="font-mono text-[10px] font-semibold text-violet">{s.index}</span>
                      <span className="truncate">{s.domain}</span>
                    </a>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function OverviewPage() {
  const { meetings } = useMeetings();
  const stats = useApi(() => api.stats(), [], { pollMs: 30000 });
  const s: Stats | undefined = stats.unsupported && meetings ? fallbackStats(meetings) : stats.data;
  const loading = !s && !stats.error;
  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const days = s?.last_7_days ?? [];

  return (
    <Page>
      <PageHeader title="Overview" description={`${greeting}. Here is what Lumi has been doing this week.`} />

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Meetings" icon={<Video />} loading={loading} value={num(s?.meetings_total)}
          sub={s ? (s.meetings_live ? <span className="text-ok">{s.meetings_live} live now</span> : "None live") : undefined}
          spark={days.length > 1 && <Sparkline values={days.map((d) => d.meetings)} tone="blue" />} />
        <StatTile label="Minutes transcribed" icon={<Clock />} loading={loading} value={num(s?.minutes_transcribed)}
          sub={s && !Number.isNaN(s.minutes_transcribed) ? `${(s.minutes_transcribed / 60).toFixed(0)} hours of audio` : stats.unsupported ? "Needs a newer server" : undefined} />
        <StatTile label="Questions answered" icon={<MessageCircleQuestion />} loading={loading} value={num(s?.questions_answered)}
          sub={stats.unsupported ? "Needs a newer server" : days.length ? `${days.reduce((a, d) => a + d.questions, 0)} this week` : undefined}
          spark={days.length > 1 && !stats.unsupported && <Sparkline values={days.map((d) => d.questions)} />} />
        <StatTile label="Web searches" icon={<Globe />} loading={loading} value={num(s?.searches)} sub={s && !Number.isNaN(s.searches) ? "Looked up while answering" : undefined} />
        <StatTile label="Avg. answer latency" icon={<Gauge />} loading={loading} value={s ? ms(s.avg_answer_latency_ms) : "—"}
          sub={s && !Number.isNaN(s.avg_answer_latency_ms) ? (s.avg_answer_latency_ms <= 2500 ? <span className="text-ok">Within target</span> : <span className="text-warn">Above 2.5 s target</span>) : undefined} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="Last 7 days"
            description={stats.unsupported ? "Meetings per day. Question counts need a newer server." : "Meetings and questions per day"}
            actions={
              <div className="flex items-center gap-3 text-[11.5px] text-muted">
                <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-blue/80" />Meetings</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-violet" />Questions</span>
              </div>
            }
          />
          <CardBody>{days.length ? <ActivityChart days={days} /> : <Skeleton className="h-[168px]" />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Join a meeting" description="Send Lumi to a Google Meet, Teams or Zoom call by link" />
          <CardBody><JoinMeetingForm compact /></CardBody>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <div className="space-y-6">
          <DetectionsCard />
          <LiveMeetings meetings={meetings} />
          <Card className="p-4">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">Browse everything</div>
                <p className="mt-0.5 text-[12.5px] text-muted">Search transcripts, summaries and sources across every meeting.</p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {[["/meetings", "All meetings"], ["/summaries", "Summaries"], ["/sources", "Sources"], ["/activity", "Agent activity"]].map(([to, label]) => (
                <Link key={to} to={to} className={cn("group flex h-9 items-center justify-between rounded-sm border border-line bg-surface-2 px-3 text-[12.5px] text-muted transition-colors hover:border-line-strong hover:text-fg")}>
                  {label}<ArrowUpRight className="size-3.5 text-faint group-hover:text-fg" />
                </Link>
              ))}
            </div>
          </Card>
        </div>
        <RecentAnswers meetings={meetings} />
      </div>
    </Page>
  );
}

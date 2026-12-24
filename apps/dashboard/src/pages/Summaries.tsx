import { CircleCheck, CircleHelp, Copy, FileText, Hash, Lightbulb, ListChecks, RefreshCw, Search, Sparkles, Video } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ErrorState } from "../components/ErrorState";
import { ExportMenu } from "../components/ExportMenu";
import { Avatar, PlatformIcon } from "../components/meeting-bits";
import { Page, PageHeader } from "../components/PageHeader";
import { Badge } from "../components/ui/badge";
import { Button, buttonVariants } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Input } from "../components/ui/input";
import { Skeleton } from "../components/ui/skeleton";
import { toast } from "../components/ui/toast";
import { useApi } from "../hooks/useApi";
import { useMeetings } from "../hooks/useMeetings";
import { api } from "../lib/api";
import { useEvents } from "../lib/events";
import { summaryMarkdown } from "../lib/exporters";
import { duration, isActive, meetingTitle, platformLabel, relative, when } from "../lib/format";
import type { Meeting, Summary } from "../lib/types";
import { cn, copyText } from "../lib/utils";

function Section({ icon, title, count, children }: { icon: ReactNode; title: string; count?: number; children: ReactNode }) {
  return (
    <section className="border-t border-line px-6 py-5">
      <h3 className="mb-3 flex items-center gap-2 text-[13px] font-medium text-fg [&_svg]:size-4 [&_svg]:text-muted">
        {icon}{title}{count !== undefined && <span className="text-[12px] font-normal tabular-nums text-faint">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

function Bullets({ items, mark = "dot" }: { items: string[]; mark?: "dot" | "check" | "question" }) {
  return (
    <ul className="space-y-2">
      {items.map((x, i) => (
        <li key={i} className="flex gap-3 text-[13.5px] leading-relaxed text-fg">
          {mark === "dot" && <span className="mt-[9px] size-1 shrink-0 rounded-full bg-faint" />}
          {mark === "check" && <CircleCheck className="mt-[3px] size-4 shrink-0 text-ok" aria-hidden />}
          {mark === "question" && <CircleHelp className="mt-[3px] size-4 shrink-0 text-warn" aria-hidden />}
          <span>{x}</span>
        </li>
      ))}
    </ul>
  );
}

function SummaryDocument({ meeting, summary, onRegenerate, busy }: { meeting: Meeting; summary: Summary; onRegenerate: () => void; busy: boolean }) {
  async function copy() {
    const ok = await copyText(summaryMarkdown(summary, meeting));
    if (ok) toast.success("Copied as Markdown");
    else toast.error("Couldn't copy to the clipboard");
  }
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start gap-4 px-6 pb-5 pt-6">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[12px] text-muted">
            <Sparkles className="size-3.5 text-violet" aria-hidden />Minutes written by {meeting.bot_name}
          </div>
          <h2 className="mt-1.5 text-[18px] font-semibold tracking-[-0.01em]">{summary.title || meetingTitle(meeting)}</h2>
          <div className="mt-1 text-[12.5px] text-muted">
            {platformLabel(meeting.platform)} · {when(meeting.started_at ?? meeting.created_at)}
            {meeting.started_at && ` · ${duration(meeting.started_at, meeting.ended_at)}`}
            {meeting.participants?.length ? ` · ${meeting.participants.length} people` : ""}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/meetings/${meeting.id}`} className={buttonVariants({ variant: "outline" })}><Video />Meeting page</Link>
          <Button variant="outline" icon={<Copy />} onClick={copy}>Copy as Markdown</Button>
          <Button variant="outline" icon={<RefreshCw />} loading={busy} onClick={onRegenerate} disabled={isActive(meeting.status)}>Regenerate</Button>
          <ExportMenu id={meeting.id} name={summary.title || meetingTitle(meeting)} />
        </div>
      </div>

      {summary.overview && (
        <section className="border-t border-line px-6 py-5">
          <h3 className="sr-only">Overview</h3>
          <p className="max-w-3xl text-[14px] leading-[1.7] text-fg">{summary.overview}</p>
          {!!summary.topics?.length && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              <Hash className="size-3.5 text-faint" aria-label="Topics" />
              {summary.topics.map((t) => <Badge key={t} tone="neutral" className="h-6 px-2 text-[12px]">{t}</Badge>)}
            </div>
          )}
        </section>
      )}

      {summary.key_points.length > 0 && <Section icon={<Lightbulb />} title="Key points" count={summary.key_points.length}><Bullets items={summary.key_points} /></Section>}
      {summary.decisions.length > 0 && <Section icon={<CircleCheck />} title="Decisions" count={summary.decisions.length}><Bullets items={summary.decisions} mark="check" /></Section>}

      {summary.action_items.length > 0 && (
        <Section icon={<ListChecks />} title="Action items" count={summary.action_items.length}>
          <div className="overflow-hidden rounded-sm border border-line">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-surface-2 text-[11.5px] text-muted">
                <tr>
                  <th scope="col" className="w-[30%] px-3 py-2 font-medium">Owner</th>
                  <th scope="col" className="px-3 py-2 font-medium">Task</th>
                  <th scope="col" className="w-px whitespace-nowrap px-3 py-2 text-right font-medium">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {summary.action_items.map((a, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2.5">
                      {a.owner ? (
                        <span className="flex items-center gap-2"><Avatar name={a.owner} className="size-6 text-[10px]" /><span className="truncate">{a.owner}</span></span>
                      ) : <span className="text-faint">Unassigned</span>}
                    </td>
                    <td className="px-3 py-2.5 leading-relaxed">{a.task}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">{a.due ? <Badge tone="amber">{a.due}</Badge> : <span className="text-faint">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {summary.open_questions.length > 0 && <Section icon={<CircleHelp />} title="Open questions" count={summary.open_questions.length}><Bullets items={summary.open_questions} mark="question" /></Section>}
    </Card>
  );
}

export default function SummariesPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { meetings, upsert } = useMeetings();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  const list = useMemo(() => (meetings ?? []).filter((m) => m.status !== "failed").filter((m) => !q || `${meetingTitle(m)} ${m.summary?.overview ?? ""}`.toLowerCase().includes(q.toLowerCase())), [meetings, q]);

  useEffect(() => {
    if (id || !meetings?.length) return;
    const first = meetings.find((m) => m.summary) ?? meetings[0];
    nav(`/summaries/${first.id}`, { replace: true });
  }, [id, meetings, nav]);

  const { data, error, loading, reload, setData } = useApi(() => api.meeting(id!), [id], { enabled: !!id });
  useEvents(id ?? null, (e) => {
    if (e.type === "summary") setData((d) => (d ? { ...d, meeting: { ...d.meeting, summary: e.data } } : d));
    if (e.type === "status") setData((d) => (d ? { ...d, meeting: { ...d.meeting, ...e.data } } : d));
  });

  async function regenerate() {
    if (!id) return;
    setBusy(true);
    try {
      const summary = await api.regenerateSummary(id);
      setData((d) => (d ? { ...d, meeting: { ...d.meeting, summary } } : d));
      if (data) upsert({ ...data.meeting, summary });
      toast.success("Summary regenerated");
    } catch (e) {
      toast.error("Couldn't regenerate the summary", e);
    } finally {
      setBusy(false);
    }
  }

  const m = data?.meeting;

  return (
    <Page wide>
      <PageHeader title="Summaries" description="Minutes for every meeting: overview, decisions, action items and open questions." />
      {meetings && meetings.length === 0 ? (
        <Card><EmptyState icon={<FileText />} title="No summaries yet" action={<Link to="/meetings" className={buttonVariants({ variant: "outline" })}>Go to meetings</Link>}>Lumi writes minutes when a meeting ends.</EmptyState></Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="min-w-0">
            <Input icon={<Search />} placeholder="Filter meetings" aria-label="Filter meetings" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2" />
            <nav aria-label="Meetings" className="space-y-px">
              {!meetings ? (
                [0, 1, 2, 3].map((i) => <Skeleton key={i} className="mb-2 h-12" />)
              ) : (
                list.map((x) => (
                  <Link
                    key={x.id}
                    to={`/summaries/${x.id}`}
                    aria-current={x.id === id ? "page" : undefined}
                    className={cn("flex items-center gap-3 rounded-sm px-2.5 py-2 transition-colors", x.id === id ? "bg-active" : "hover:bg-hover")}
                  >
                    <PlatformIcon platform={x.platform} className="size-7 [&_svg]:size-3.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-fg">{meetingTitle(x)}</span>
                      <span className="block truncate text-[11.5px] text-muted">
                        {relative(x.started_at ?? x.created_at)} · {x.summary ? `${x.summary.action_items.length} action items` : isActive(x.status) ? "In progress" : "No summary"}
                      </span>
                    </span>
                  </Link>
                ))
              )}
            </nav>
          </aside>

          <div className="min-w-0">
            {error ? (
              <Card><ErrorState error={error} onRetry={reload} /></Card>
            ) : loading || !m ? (
              <Card className="space-y-4 p-6"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-16" /><Skeleton className="h-24" /><Skeleton className="h-32" /></Card>
            ) : m.summary ? (
              <SummaryDocument meeting={m} summary={m.summary} onRegenerate={regenerate} busy={busy} />
            ) : (
              <Card>
                <EmptyState
                  icon={<FileText />}
                  title={isActive(m.status) ? "Minutes are written when the meeting ends" : "This meeting has no summary yet"}
                  action={
                    isActive(m.status) ? (
                      <Link to={`/meetings/${m.id}`} className={buttonVariants({ variant: "outline" })}><Video />Open meeting page</Link>
                    ) : (
                      <Button variant="primary" icon={<Sparkles />} loading={busy} onClick={regenerate} disabled={!data?.segments.length}>Generate summary</Button>
                    )
                  }
                >
                  {isActive(m.status)
                    ? "Running notes and action items are on the meeting page in the meantime."
                    : data?.segments.length
                      ? `${data.segments.length} transcript lines are ready to summarise.`
                      : "There is no transcript to summarise."}
                </EmptyState>
              </Card>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}

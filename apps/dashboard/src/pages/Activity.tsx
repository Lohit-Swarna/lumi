import { Activity as ActivityIcon, Pause, Play, RotateCw, SearchX } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AgentChip, StatusMark } from "../components/ActivityRow";
import { Meter } from "../components/charts";
import { ErrorState } from "../components/ErrorState";
import { MeetingSelect } from "../components/MeetingSelect";
import { Page, PageHeader } from "../components/PageHeader";
import { Unsupported } from "../components/Unsupported";
import { Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardHeader } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Segmented } from "../components/ui/segmented";
import { SkeletonRows } from "../components/ui/skeleton";
import { useApi } from "../hooks/useApi";
import { useMeetings } from "../hooks/useMeetings";
import { agentMeta } from "../lib/agents";
import { api } from "../lib/api";
import { useEvents } from "../lib/events";
import { meetingTitle, ms, timeOfDay, when } from "../lib/format";
import { AGENTS, type Activity } from "../lib/types";
import { cn } from "../lib/utils";

type StatusFilter = "all" | "ok" | "error" | "skipped";

export default function ActivityPage() {
  const { meetings } = useMeetings();
  const [params, setParams] = useSearchParams();
  const meeting = params.get("meeting") ?? "";
  const [agents, setAgents] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<StatusFilter>("all");
  const [live, setLive] = useState(true);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const { data, error, loading, unsupported, reload, setData } = useApi(() => api.activity({ meeting_id: meeting || undefined, limit: 300 }), [meeting]);

  const connected = useEvents(live && !unsupported ? "*" : null, (e) => {
    if (e.type !== "activity") return;
    if (meeting && e.meeting_id !== meeting) return;
    const key = String(e.data.id);
    setData((list) => [e.data, ...(list ?? []).filter((x) => String(x.id) !== key)].slice(0, 500));
    setFresh((s) => new Set(s).add(key));
    window.setTimeout(() => setFresh((s) => { const n = new Set(s); n.delete(key); return n; }), 1800);
  });

  const titles = useMemo(() => new Map((meetings ?? []).map((m) => [m.id, meetingTitle(m)])), [meetings]);
  const all = data ?? [];
  const rows = useMemo(
    () => all.filter((a) => (agents.size ? agents.has(a.agent) : true)).filter((a) => (status === "all" ? true : a.status === status)),
    [all, agents, status],
  );
  const byAgent = useMemo(() => {
    const m = new Map<string, { n: number; total: number; errors: number }>();
    for (const a of all) {
      const cur = m.get(a.agent) ?? { n: 0, total: 0, errors: 0 };
      cur.n += 1;
      cur.total += a.duration_ms;
      if (a.status === "error") cur.errors += 1;
      m.set(a.agent, cur);
    }
    return AGENTS.map((name) => ({ name, ...(m.get(name) ?? { n: 0, total: 0, errors: 0 }) }));
  }, [all]);
  const maxAvg = Math.max(1, ...byAgent.map((a) => (a.n ? a.total / a.n : 0)));
  const maxDur = Math.max(1, ...rows.map((r) => r.duration_ms));
  const toggleAgent = (name: string) => setAgents((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });

  return (
    <Page wide>
      <PageHeader
        title="Agent activity"
        description="What each agent did, step by step: listening, transcription, intent, research, answers, voice and memory."
        actions={
          <>
            {meetings && (
              <MeetingSelect className="w-60" meetings={meetings} value={meeting} allLabel="All meetings"
                onChange={(v) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set("meeting", v); else n.delete("meeting"); return n; }, { replace: true })} />
            )}
            <Button variant="outline" onClick={() => setLive(!live)} aria-pressed={live} title={live ? "Pause live updates" : "Resume live updates"}
              icon={live ? <span className="flex size-4 items-center justify-center"><Dot tone={connected ? "green" : "amber"} pulse={connected} /></span> : <Play />}>
              {live ? "Live" : "Paused"}{live && <Pause className="text-faint" />}
            </Button>
            <Button variant="ghost" size="icon" aria-label="Refresh" onClick={() => void reload()}><RotateCw /></Button>
          </>
        }
      />

      {unsupported ? (
        <Card><Unsupported endpoint="GET /api/activity" what="The agent monitor" /></Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => setAgents(new Set())} className={cn("inline-flex h-7 items-center rounded-sm border px-2.5 text-[12.5px] font-medium transition-colors", agents.size === 0 ? "border-line-strong bg-active text-fg" : "border-line text-muted hover:text-fg")}>All agents</button>
              {AGENTS.map((name) => {
                const meta = agentMeta(name);
                const on = agents.has(name);
                const Icon = meta.icon;
                return (
                  <button key={name} type="button" aria-pressed={on} onClick={() => toggleAgent(name)}
                    className={cn("inline-flex h-7 items-center gap-1.5 rounded-sm border px-2 text-[12.5px] transition-colors", on ? "border-line-strong bg-active text-fg" : "border-line text-muted hover:text-fg")}>
                    <Icon className="size-3.5" style={{ color: meta.color }} aria-hidden />{meta.label}
                  </button>
                );
              })}
            </div>
            <div className="mb-3 flex items-center gap-3">
              <Segmented aria-label="Status" size="sm" value={status} onChange={setStatus} options={[{ value: "all", label: "All" }, { value: "ok", label: "OK" }, { value: "error", label: "Errors" }, { value: "skipped", label: "Skipped" }]} />
              <span className="ml-auto text-[12px] tabular-nums text-muted">{data ? `${rows.length} steps` : ""}</span>
            </div>

            <Card className="overflow-hidden">
              {loading ? (
                <SkeletonRows rows={9} />
              ) : error ? (
                <ErrorState error={error} onRetry={reload} />
              ) : all.length === 0 ? (
                <EmptyState icon={<ActivityIcon />} title="No agent activity yet">Start a meeting or open a test room. Each step the agents take appears here, live.</EmptyState>
              ) : rows.length === 0 ? (
                <EmptyState icon={<SearchX />} title="No steps match these filters" action={<Button size="sm" variant="outline" onClick={() => { setAgents(new Set()); setStatus("all"); }}>Clear filters</Button>} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-line text-[11.5px] text-muted">
                        <th scope="col" className="w-px whitespace-nowrap px-4 py-2.5 font-medium">Time</th>
                        <th scope="col" className="w-px whitespace-nowrap px-3 py-2.5 font-medium">Agent</th>
                        <th scope="col" className="w-full px-3 py-2.5 font-medium">Step</th>
                        <th scope="col" className="hidden w-px whitespace-nowrap px-3 py-2.5 font-medium lg:table-cell">Meeting</th>
                        <th scope="col" className="w-px whitespace-nowrap px-4 py-2.5 text-right font-medium">Duration</th>
                      </tr>
                    </thead>
                    <tbody>
                      <AnimatePresence initial={false}>
                        {rows.slice(0, 250).map((a: Activity) => (
                          <motion.tr
                            key={String(a.id)}
                            layout="position"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.25 }}
                            className={cn("border-b border-line/70 transition-colors duration-700 hover:bg-hover", fresh.has(String(a.id)) && "bg-violet-soft")}
                          >
                            <td className="whitespace-nowrap px-4 py-2 font-mono text-[11.5px] tabular-nums text-muted" title={when(a.created_at)}>{timeOfDay(a.created_at)}</td>
                            <td className="whitespace-nowrap px-3 py-2"><AgentChip agent={a.agent} /></td>
                            <td className="max-w-0 px-3 py-2">
                              <div className="flex items-center gap-2">
                                <span className={cn("truncate", a.status === "error" ? "text-bad" : a.status === "skipped" ? "text-muted" : "text-fg")}>{a.action}</span>
                                <StatusMark status={a.status} />
                              </div>
                              {a.detail && <div className="truncate text-[12px] text-muted" title={a.detail}>{a.detail}</div>}
                            </td>
                            <td className="hidden max-w-[180px] px-3 py-2 lg:table-cell">
                              {a.meeting_id ? <Link to={`/meetings/${a.meeting_id}`} className="block truncate text-[12.5px] text-muted hover:text-fg">{titles.get(a.meeting_id) ?? a.meeting_id}</Link> : <span className="text-faint">—</span>}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2">
                              <div className="flex items-center justify-end gap-2">
                                <Meter value={a.duration_ms} max={maxDur} tone={a.status === "error" ? "red" : "violet"} className="w-14" />
                                <span className="w-14 text-right text-[12px] tabular-nums text-muted">{a.duration_ms ? ms(a.duration_ms) : "—"}</span>
                              </div>
                            </td>
                          </motion.tr>
                        ))}
                      </AnimatePresence>
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          <aside>
            <Card>
              <CardHeader title="By agent" description="Steps and average duration" />
              <ul className="px-2 pb-2">
                {byAgent.map((a) => {
                  const meta = agentMeta(a.name);
                  const Icon = meta.icon;
                  const avg = a.n ? a.total / a.n : 0;
                  return (
                    <li key={a.name}>
                      <button type="button" onClick={() => toggleAgent(a.name)} className={cn("w-full rounded-sm px-2 py-2 text-left transition-colors hover:bg-hover", agents.has(a.name) && "bg-active")}>
                        <div className="flex items-center gap-2 text-[12.5px]">
                          <Icon className="size-3.5" style={{ color: meta.color }} aria-hidden />
                          <span className="text-fg">{meta.label}</span>
                          {a.errors > 0 && <span className="text-[11px] text-bad">{a.errors} err</span>}
                          <span className="ml-auto tabular-nums text-muted">{a.n}</span>
                          <span className="w-14 text-right tabular-nums text-faint">{a.n ? ms(avg) : "—"}</span>
                        </div>
                        <Meter value={avg} max={maxAvg} className="mt-1.5" tone="neutral" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          </aside>
        </div>
      )}
    </Page>
  );
}

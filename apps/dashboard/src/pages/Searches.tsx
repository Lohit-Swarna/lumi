import { ChevronRight, Database, ExternalLink, Search, SearchX, Timer, Zap } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Meter } from "../components/charts";
import { ErrorState } from "../components/ErrorState";
import { MeetingSelect } from "../components/MeetingSelect";
import { Page, PageHeader } from "../components/PageHeader";
import { Unsupported } from "../components/Unsupported";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Input } from "../components/ui/input";
import { Segmented } from "../components/ui/segmented";
import { SkeletonRows } from "../components/ui/skeleton";
import { useApi } from "../hooks/useApi";
import { useMeetings } from "../hooks/useMeetings";
import { api } from "../lib/api";
import { meetingTitle, ms, relative, when } from "../lib/format";
import type { SearchRecord } from "../lib/types";
import { cn } from "../lib/utils";

function median(xs: number[]) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function Results({ r }: { r: SearchRecord }) {
  const max = Math.max(...r.results.map((x) => x.score ?? 0), 0.01);
  return (
    <ol className="space-y-0.5 py-2">
      {r.results.map((x, i) => (
        <li key={`${x.url}-${i}`}>
          <a href={x.url} target="_blank" rel="noreferrer noopener" className="group grid grid-cols-[28px_minmax(0,1fr)_120px] items-start gap-3 rounded-sm px-2 py-2 transition-colors hover:bg-hover sm:grid-cols-[28px_minmax(0,1fr)_88px_120px]">
            <span className="pt-0.5 text-right font-mono text-[11.5px] tabular-nums text-faint">#{i + 1}</span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-medium text-fg group-hover:underline">{x.title}</span>
                <ExternalLink className="size-3 shrink-0 text-faint opacity-0 group-hover:opacity-100" aria-hidden />
              </span>
              <span className="block truncate text-[12px] text-muted">{x.domain}</span>
              {x.snippet && <span className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-muted">{x.snippet}</span>}
            </span>
            <span className="hidden pt-0.5 text-[11.5px] text-muted sm:block">{x.engine ?? ""}</span>
            <span className="flex items-center gap-2 pt-1">
              <Meter value={x.score ?? 0} max={max} className="flex-1" />
              <span className="w-8 text-right text-[11.5px] tabular-nums text-muted">{typeof x.score === "number" ? x.score.toFixed(2) : "—"}</span>
            </span>
          </a>
        </li>
      ))}
    </ol>
  );
}

export default function SearchesPage() {
  const { meetings } = useMeetings();
  const [meeting, setMeeting] = useState("");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "live" | "cached">("all");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const { data, error, loading, unsupported, reload } = useApi(() => api.searches({ meeting_id: meeting || undefined, limit: 200 }), [meeting]);

  const titles = useMemo(() => new Map((meetings ?? []).map((m) => [m.id, meetingTitle(m)])), [meetings]);
  const list = useMemo(
    () => (data ?? []).filter((r) => (kind === "cached" ? r.cached : kind === "live" ? !r.cached : true)).filter((r) => !q || r.query.toLowerCase().includes(q.toLowerCase())),
    [data, kind, q],
  );
  const all = data ?? [];
  const hitRate = all.length ? all.filter((r) => r.cached).length / all.length : NaN;
  const med = median(all.filter((r) => !r.cached).map((r) => r.latency_ms));
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <Page>
      <PageHeader title="Search history" description="Every web search the research agent ran, with the ranked results it read." />

      {unsupported ? (
        <Card><Unsupported endpoint="GET /api/searches" what="Search history" /></Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-px overflow-hidden rounded-md border border-line bg-line">
            {[
              { icon: <Search />, label: "Searches", value: data ? String(all.length) : "—" },
              { icon: <Database />, label: "Cache hit rate", value: Number.isNaN(hitRate) ? "—" : `${Math.round(hitRate * 100)}%` },
              { icon: <Timer />, label: "Median latency (uncached)", value: ms(med) },
            ].map((x) => (
              <div key={x.label} className="bg-surface-1 px-4 py-3">
                <div className="flex items-center gap-1.5 text-[12px] text-muted [&_svg]:size-3.5 [&_svg]:text-faint">{x.icon}{x.label}</div>
                <div className="mt-1 text-[18px] font-semibold tabular-nums tracking-tight">{x.value}</div>
              </div>
            ))}
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Input icon={<Search />} className="w-full sm:w-72" placeholder="Filter queries" aria-label="Filter queries" value={q} onChange={(e) => setQ(e.target.value)} />
            {meetings && <MeetingSelect className="w-60" meetings={meetings} value={meeting} onChange={setMeeting} allLabel="All meetings" />}
            <Segmented aria-label="Result source" value={kind} onChange={setKind} options={[{ value: "all", label: "All" }, { value: "live", label: "Live" }, { value: "cached", label: "Cached" }]} />
          </div>

          <Card className="overflow-hidden">
            {loading ? (
              <SkeletonRows rows={7} />
            ) : error ? (
              <ErrorState error={error} onRetry={reload} />
            ) : all.length === 0 ? (
              <EmptyState icon={<Search />} title="No searches yet">When someone asks a question that needs fresh facts, the research agent searches the web through SearXNG and the query shows up here.</EmptyState>
            ) : list.length === 0 ? (
              <EmptyState icon={<SearchX />} title="No searches match these filters" />
            ) : (
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[11.5px] text-muted">
                    <th scope="col" className="w-full px-4 py-2.5 font-medium">Query</th>
                    <th scope="col" className="hidden w-px whitespace-nowrap px-3 py-2.5 font-medium md:table-cell">Results</th>
                    <th scope="col" className="w-px whitespace-nowrap px-3 py-2.5 text-right font-medium">Latency</th>
                    <th scope="col" className="hidden w-px whitespace-nowrap px-4 py-2.5 text-right font-medium sm:table-cell">When</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => {
                    const key = String(r.id);
                    const isOpen = open.has(key);
                    return (
                      <Fragment key={key}>
                        <tr className={cn("border-b border-line transition-colors hover:bg-hover", isOpen && "bg-hover")}>
                          <td className="max-w-0 px-4 py-2.5">
                            <button type="button" data-expand onClick={() => toggle(key)} aria-expanded={isOpen} className="flex w-full min-w-0 items-center gap-2.5 text-left outline-none focus-visible:underline">
                              <ChevronRight className={cn("size-3.5 shrink-0 text-faint transition-transform", isOpen && "rotate-90")} aria-hidden />
                              <span className="min-w-0">
                                <span className="flex items-center gap-2">
                                  <span className="truncate font-medium text-fg">{r.query}</span>
                                  {r.cached && <Badge tone="green"><Zap />Cached</Badge>}
                                </span>
                                <span className="block truncate text-[12px] text-muted">{r.meeting_id ? titles.get(r.meeting_id) ?? "Deleted meeting" : "Playground or API"}</span>
                              </span>
                            </button>
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-2.5 tabular-nums text-muted md:table-cell">{r.results.length}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"><span className={r.cached ? "text-ok" : r.latency_ms > 1500 ? "text-warn" : "text-muted"}>{ms(r.latency_ms)}</span></td>
                          <td className="hidden whitespace-nowrap px-4 py-2.5 text-right text-muted sm:table-cell" title={when(r.created_at)}>{relative(r.created_at)}</td>
                        </tr>
                        <AnimatePresence initial={false}>
                          {isOpen && (
                            <tr className="border-b border-line bg-surface-2/40">
                              <td colSpan={4} className="px-4 py-0">
                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                                  {r.meeting_id && titles.has(r.meeting_id) && (
                                    <div className="pt-2 text-[12px] text-muted">From <Link className="text-fg hover:underline" to={`/meetings/${r.meeting_id}`}>{titles.get(r.meeting_id)}</Link> · {when(r.created_at)}</div>
                                  )}
                                  <Results r={r} />
                                </motion.div>
                              </td>
                            </tr>
                          )}
                        </AnimatePresence>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </Page>
  );
}

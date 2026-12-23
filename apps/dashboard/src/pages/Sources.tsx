import { BookOpen, ExternalLink, Search, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Meter } from "../components/charts";
import { ErrorState } from "../components/ErrorState";
import { MeetingSelect } from "../components/MeetingSelect";
import { Page, PageHeader } from "../components/PageHeader";
import { Unsupported } from "../components/Unsupported";
import { buttonVariants } from "../components/ui/button";
import { Card, CardHeader } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Input } from "../components/ui/input";
import { Segmented } from "../components/ui/segmented";
import { SkeletonRows } from "../components/ui/skeleton";
import { Tooltip } from "../components/ui/tooltip";
import { useApi } from "../hooks/useApi";
import { useMeetings } from "../hooks/useMeetings";
import { api } from "../lib/api";
import { meetingTitle, relative, speakerHue, when } from "../lib/format";

function DomainTile({ domain }: { domain: string }) {
  const hue = speakerHue(domain);
  const letter = domain.replace(/^www\./, "").charAt(0).toUpperCase();
  return (
    <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-sm border border-line font-mono text-[12px] font-semibold"
      style={{ background: `color-mix(in oklab, hsl(${hue} 50% 55%) 10%, var(--mm-surface-2))`, color: `color-mix(in oklab, hsl(${hue} 60% 70%) 75%, var(--mm-text))` }}>
      {letter}
    </span>
  );
}

export default function SourcesPage() {
  const { meetings } = useMeetings();
  const [meeting, setMeeting] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"cited" | "recent">("cited");
  const { data, error, loading, unsupported, reload } = useApi(() => api.sources({ meeting_id: meeting || undefined, limit: 200 }), [meeting]);
  const titles = useMemo(() => new Map((meetings ?? []).map((m) => [m.id, meetingTitle(m)])), [meetings]);

  const all = data ?? [];
  const list = useMemo(() => {
    const f = all.filter((s) => !q || `${s.title} ${s.domain} ${s.url}`.toLowerCase().includes(q.toLowerCase()));
    return [...f].sort((a, b) => (sort === "cited" ? b.times_cited - a.times_cited || b.last_cited_at.localeCompare(a.last_cited_at) : b.last_cited_at.localeCompare(a.last_cited_at)));
  }, [all, q, sort]);
  const maxCited = Math.max(1, ...all.map((s) => s.times_cited));
  const domains = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of all) m.set(s.domain, (m.get(s.domain) ?? 0) + s.times_cited);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [all]);
  const totalCites = all.reduce((a, s) => a + s.times_cited, 0);

  return (
    <Page wide>
      <PageHeader title="Sources & references" description="Every page the assistant cited in an answer, across all meetings." />
      {unsupported ? (
        <Card><Unsupported endpoint="GET /api/sources" what="Source tracking" /></Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Input icon={<Search />} className="w-full sm:w-72" placeholder="Filter by title or domain" aria-label="Filter sources" value={q} onChange={(e) => setQ(e.target.value)} />
              {meetings && <MeetingSelect className="w-60" meetings={meetings} value={meeting} onChange={setMeeting} allLabel="All meetings" />}
              <Segmented aria-label="Sort" value={sort} onChange={setSort} options={[{ value: "cited", label: "Most cited" }, { value: "recent", label: "Recent" }]} />
            </div>
            <Card className="overflow-hidden">
              {loading ? (
                <SkeletonRows rows={7} />
              ) : error ? (
                <ErrorState error={error} onRetry={reload} />
              ) : all.length === 0 ? (
                <EmptyState icon={<BookOpen />} title="No sources cited yet">When the assistant answers with web results, each cited page is collected here so you can review and revisit it.</EmptyState>
              ) : list.length === 0 ? (
                <EmptyState icon={<SearchX />} title="No sources match" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-line text-[11.5px] text-muted">
                        <th scope="col" className="w-full px-4 py-2.5 font-medium">Source</th>
                        <th scope="col" className="w-px whitespace-nowrap px-3 py-2.5 font-medium">Times cited</th>
                        <th scope="col" className="hidden w-px whitespace-nowrap px-3 py-2.5 font-medium lg:table-cell">Meetings</th>
                        <th scope="col" className="hidden w-px whitespace-nowrap px-3 py-2.5 text-right font-medium sm:table-cell">Last cited</th>
                        <th scope="col" className="w-px px-3 py-2.5"><span className="sr-only">Open</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {list.map((s) => (
                        <tr key={s.url} className="group transition-colors hover:bg-hover">
                          <td className="max-w-0 px-4 py-2.5">
                            <div className="flex items-center gap-3">
                              <DomainTile domain={s.domain} />
                              <div className="min-w-0">
                                <a href={s.url} target="_blank" rel="noreferrer noopener" className="block truncate font-medium text-fg hover:underline">{s.title || s.url}</a>
                                <div className="truncate text-[12px] text-muted">{s.domain}</div>
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <Meter value={s.times_cited} max={maxCited} className="w-16" />
                              <span className="w-6 tabular-nums text-muted">{s.times_cited}</span>
                            </div>
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-2.5 lg:table-cell">
                            <div className="flex items-center gap-1">
                              {s.meetings.slice(0, 2).map((id) => (
                                <Link key={id} to={`/meetings/${id}`} className="inline-flex h-6 max-w-[150px] items-center truncate rounded-[5px] border border-line bg-surface-2 px-1.5 text-[11.5px] text-muted hover:border-line-strong hover:text-fg">
                                  <span className="truncate">{titles.get(id) ?? id}</span>
                                </Link>
                              ))}
                              {s.meetings.length > 2 && (
                                <Tooltip content={s.meetings.slice(2).map((id) => titles.get(id) ?? id).join(", ")}>
                                  <span tabIndex={0} className="text-[11.5px] text-faint">+{s.meetings.length - 2}</span>
                                </Tooltip>
                              )}
                            </div>
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-2.5 text-right text-muted sm:table-cell" title={when(s.last_cited_at)}>{relative(s.last_cited_at)}</td>
                          <td className="px-3 py-2.5">
                            <a href={s.url} target="_blank" rel="noreferrer noopener" aria-label={`Open ${s.title}`} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}><ExternalLink /></a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          <aside className="space-y-4">
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line">
              <div className="bg-surface-1 px-4 py-3"><div className="text-[12px] text-muted">Unique sources</div><div className="mt-1 text-[18px] font-semibold tabular-nums">{data ? all.length : "—"}</div></div>
              <div className="bg-surface-1 px-4 py-3"><div className="text-[12px] text-muted">Citations</div><div className="mt-1 text-[18px] font-semibold tabular-nums">{data ? totalCites : "—"}</div></div>
            </div>
            <Card>
              <CardHeader title="Top domains" description="By number of citations" />
              <ul className="space-y-2.5 px-4 pb-4">
                {domains.map(([d, n]) => (
                  <li key={d}>
                    <div className="mb-1 flex items-center justify-between text-[12.5px]"><span className="truncate">{d}</span><span className="tabular-nums text-muted">{n}</span></div>
                    <Meter value={n} max={domains[0][1]} tone="blue" />
                  </li>
                ))}
                {!domains.length && <li className="text-[12.5px] text-muted">Nothing cited yet.</li>}
              </ul>
            </Card>
          </aside>
        </div>
      )}
    </Page>
  );
}

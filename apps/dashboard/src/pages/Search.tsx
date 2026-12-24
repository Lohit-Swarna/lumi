import { FileText, ListChecks, NotebookPen, ScrollText, Search as SearchIcon } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ErrorState } from "../components/ErrorState";
import { Page, PageHeader } from "../components/PageHeader";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { Input } from "../components/ui/input";
import { Skeleton } from "../components/ui/skeleton";
import { api, isUnsupported } from "../lib/api";
import { clock, when } from "../lib/format";
import { groupHits, highlight, hitLink, KIND_LABEL } from "../lib/search";
import type { SearchHit } from "../lib/types";

const KIND_ICON: Record<string, typeof ScrollText> = { transcript: ScrollText, notes: NotebookPen, action_item: ListChecks, doc: FileText };

function Snippet({ text, q }: { text: string; q: string }) {
  return (
    <>
      {highlight(text, q).map((p, i) =>
        p.match ? <mark key={i} className="rounded-[3px] bg-violet-soft px-0.5 text-fg">{p.text}</mark> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}

/** Search across every meeting: transcripts, notes, action items and docs, grouped by meeting (GET /api/search). */
export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const [draft, setDraft] = useState(q);
  const [state, setState] = useState<{ q: string; hits?: SearchHit[]; error?: unknown }>({ q: "" });

  useEffect(() => setDraft(q), [q]);
  useEffect(() => {
    if (!q) {
      setState({ q: "" });
      return;
    }
    let alive = true;
    setState({ q });
    api.search(q).then(
      (hits) => alive && setState({ q, hits }),
      (error) => alive && setState({ q, error }),
    );
    return () => {
      alive = false;
    };
  }, [q]);

  const groups = useMemo(() => groupHits(state.hits ?? []), [state.hits]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const v = draft.trim();
    setParams(v ? { q: v } : {}, { replace: false });
  }

  return (
    <Page>
      <PageHeader title="Search meetings" description="Find what was said, noted, decided or written in any meeting." />
      <form onSubmit={submit} role="search" className="mb-6 flex gap-2">
        <Input aria-label="Search all meetings" placeholder="Search all meetings, e.g. venue budget" value={draft} onChange={(e) => setDraft(e.target.value)} className="flex-1" autoFocus />
        <Button type="submit" variant="primary" icon={<SearchIcon />} disabled={!draft.trim()}>Search</Button>
      </form>

      {!q ? (
        <Card><EmptyState icon={<SearchIcon />} title="Search every meeting">Transcripts, notes, action items and docs. Each result opens the meeting at that moment.</EmptyState></Card>
      ) : state.error ? (
        isUnsupported(state.error) ? (
          <Card><EmptyState icon={<SearchIcon />} title="Search isn't available yet">Update Lumi to search across meetings. You can still ask your meetings a question.</EmptyState></Card>
        ) : (
          <Card><ErrorState error={state.error} title="Couldn't search" /></Card>
        )
      ) : !state.hits ? (
        <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : groups.length === 0 ? (
        <Card><EmptyState icon={<SearchIcon />} title={`Nothing found for “${q}”`}>Try fewer or different words.</EmptyState></Card>
      ) : (
        <div className="space-y-4">
          <p className="text-[12.5px] text-muted" role="status">
            {state.hits.length} result{state.hits.length === 1 ? "" : "s"} in {groups.length} meeting{groups.length === 1 ? "" : "s"}
          </p>
          {groups.map((g) => (
            <Card key={g.meeting_id} role="region" aria-label={g.title}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line px-4 py-2.5">
                <Link to={`/meetings/${encodeURIComponent(g.meeting_id)}`} className="text-[13.5px] font-medium hover:underline">{g.title}</Link>
                {g.date && <span className="text-[12px] text-muted">{when(g.date)}</span>}
                <span className="ml-auto text-[12px] tabular-nums text-faint">{g.hits.length} match{g.hits.length === 1 ? "" : "es"}</span>
              </div>
              <ul className="divide-y divide-line">
                {g.hits.map((h, i) => {
                  const Icon = KIND_ICON[h.kind] ?? ScrollText;
                  return (
                    <li key={i}>
                      <Link to={hitLink(h)} className="flex gap-3 px-4 py-2.5 transition-colors hover:bg-hover" data-kind={h.kind}>
                        <Icon className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 text-[11.5px] text-muted">
                            <Badge>{KIND_LABEL[h.kind] ?? "Match"}</Badge>
                            {h.kind === "transcript" && typeof h.offset_s === "number" && <span className="tabular-nums">{clock(h.offset_s)}</span>}
                          </span>
                          <span className="mt-1 block text-[13px] leading-relaxed text-fg"><Snippet text={h.snippet} q={q} /></span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </Page>
  );
}

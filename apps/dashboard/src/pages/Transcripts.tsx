import { ChevronDown, ChevronUp, Clock, Copy, Filter, Languages, MessageSquare, ScrollText, Search, SearchX, Video } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Meter } from "../components/charts";
import { ErrorState } from "../components/ErrorState";
import { ExportMenu } from "../components/ExportMenu";
import { Avatar, speakerColor, StatusBadge } from "../components/meeting-bits";
import { MeetingSelect } from "../components/MeetingSelect";
import { Page, PageHeader } from "../components/PageHeader";
import { Button, buttonVariants } from "../components/ui/button";
import { Card, CardHeader } from "../components/ui/card";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { EmptyState } from "../components/ui/empty-state";
import { Input } from "../components/ui/input";
import { SkeletonRows } from "../components/ui/skeleton";
import { Switch } from "../components/ui/switch";
import { toast } from "../components/ui/toast";
import { useApi } from "../hooks/useApi";
import { useMeetings } from "../hooks/useMeetings";
import { api } from "../lib/api";
import { transcriptText } from "../lib/exporters";
import { clock, meetingTitle, parseClock, platformLabel, when } from "../lib/format";
import type { Segment } from "../lib/types";
import { cn, copyText } from "../lib/utils";

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Highlight every occurrence of `q`; `currentIdx` marks the active hit among this line's hits. */
function Highlight({ text, q, currentIdx }: { text: string; q: string; currentIdx: number }) {
  if (!q) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRe(q)})`, "gi"));
  let hit = -1;
  const out: ReactNode[] = parts.map((p, i) => {
    if (i % 2 === 0) return p;
    hit++;
    return <mark key={i} className={cn("hit", hit === currentIdx && "hit-current")} data-current={hit === currentIdx || undefined}>{p}</mark>;
  });
  return <>{out}</>;
}

function countHits(text: string, q: string) {
  if (!q) return 0;
  return (text.match(new RegExp(escapeRe(q), "gi")) ?? []).length;
}

export default function TranscriptsPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const { meetings } = useMeetings();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [translations, setTranslations] = useState(true);
  const [jump, setJump] = useState("");
  const [current, setCurrent] = useState(0);
  const [flash, setFlash] = useState<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // Without an id, open the most recent meeting that has a transcript.
  useEffect(() => {
    if (id || !meetings?.length) return;
    const first = meetings.find((m) => m.started_at) ?? meetings[0];
    nav(`/transcripts/${first.id}${location.search}`, { replace: true });
  }, [id, meetings, nav]);

  const { data, error, loading, reload } = useApi(() => api.meeting(id!), [id], { enabled: !!id });
  useEffect(() => {
    setHidden(new Set());
    setCurrent(0);
  }, [id]);

  const segments = data?.segments ?? [];
  const speakers = useMemo(() => {
    const map = new Map<string, { name: string; seconds: number; lines: number; words: number }>();
    for (const s of segments) {
      const cur = map.get(s.speaker) ?? { name: s.speaker, seconds: 0, lines: 0, words: 0 };
      cur.seconds += s.duration_s;
      cur.lines += 1;
      cur.words += s.text.split(/\s+/).filter(Boolean).length;
      map.set(s.speaker, cur);
    }
    return [...map.values()].sort((a, b) => b.seconds - a.seconds);
  }, [segments]);
  const visible = useMemo(() => segments.filter((s) => !hidden.has(s.speaker)), [segments, hidden]);
  const needle = q.trim();
  const hits = useMemo(() => {
    const list: { seg: number; idx: number }[] = [];
    for (const s of visible) {
      const n = countHits(s.text, needle) + (translations ? countHits(s.translation, needle) : 0);
      for (let i = 0; i < n; i++) list.push({ seg: s.id, idx: i });
    }
    return list;
  }, [visible, needle, translations]);
  const active = hits.length ? hits[Math.min(current, hits.length - 1)] : null;

  const userMoved = useRef(false);
  useEffect(() => setCurrent(0), [needle]);
  useEffect(() => {
    if (!active || !userMoved.current) return;
    listRef.current?.querySelector('mark[data-current="true"]')?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [active]);

  function step(dir: 1 | -1) {
    if (!hits.length) return;
    userMoved.current = true;
    setCurrent((c) => (c + dir + hits.length) % hits.length);
  }

  function jumpTo() {
    const t = parseClock(jump);
    if (t === null) {
      toast.error("Use a time like 12:30 or 1:02:00");
      return;
    }
    const seg = visible.find((s) => s.offset_s + s.duration_s >= t) ?? visible[visible.length - 1];
    if (!seg) return;
    document.getElementById(`seg-${seg.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(seg.id);
    window.setTimeout(() => setFlash(null), 1600);
  }

  async function copy() {
    const ok = await copyText(transcriptText(visible, { translations }));
    if (ok) toast.success("Transcript copied", `${visible.length} lines`);
    else toast.error("Couldn't copy to the clipboard");
  }

  const m = data?.meeting;
  const total = segments.length ? segments[segments.length - 1].offset_s + segments[segments.length - 1].duration_s : 0;
  const maxSpeaker = speakers[0]?.seconds ?? 0;

  if (meetings && meetings.length === 0)
    return (
      <Page>
        <PageHeader title="Transcripts" />
        <Card><EmptyState icon={<ScrollText />} title="No transcripts yet" action={<Link to="/meetings" className={buttonVariants({ variant: "outline" })}>Go to meetings</Link>}>Transcripts appear here once the assistant has joined a meeting.</EmptyState></Card>
      </Page>
    );

  return (
    <Page wide>
      <PageHeader
        eyebrow="Transcript"
        title={m ? meetingTitle(m) : "Transcripts"}
        description={m && <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">{platformLabel(m.platform)} · {when(m.started_at ?? m.created_at)} · {clock(total)} · {segments.length} lines <StatusBadge status={m.status} /></span>}
        actions={
          <>
            {meetings && <MeetingSelect className="w-64" meetings={meetings} value={id ?? ""} onChange={(v) => nav(`/transcripts/${v}`)} />}
            {m && <Link to={`/meetings/${m.id}`} className={buttonVariants({ variant: "outline" })}><Video />Meeting</Link>}
          </>
        }
      />

      {error ? (
        <Card><ErrorState error={error} onRetry={reload} /></Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
          <div className="min-w-0">
            <div className="sticky top-0 z-10 -mx-1 mb-3 flex flex-wrap items-center gap-2 bg-bg px-1 py-2">
              <div className="flex w-full items-center gap-1 sm:w-auto">
                <Input
                  icon={<Search />}
                  className="min-w-0 flex-1 sm:w-60 sm:flex-none"
                  placeholder="Search in transcript"
                  aria-label="Search in transcript"
                  value={q}
                  onChange={(e) => { userMoved.current = true; setQ(e.target.value); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      step(e.shiftKey ? -1 : 1);
                    }
                  }}
                />
                {needle && (
                  <>
                    <span className="w-14 shrink-0 text-center text-[12px] tabular-nums text-muted" aria-live="polite">{hits.length ? `${Math.min(current, hits.length - 1) + 1} / ${hits.length}` : "0"}</span>
                    <Button size="icon-sm" variant="ghost" aria-label="Previous match" onClick={() => step(-1)} disabled={!hits.length}><ChevronUp /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Next match" onClick={() => step(1)} disabled={!hits.length}><ChevronDown /></Button>
                  </>
                )}
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" icon={<Filter />}>Speakers{hidden.size > 0 && <span className="rounded-[4px] bg-violet-soft px-1 text-[11px] text-violet">{speakers.length - hidden.size}/{speakers.length}</span>}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-52">
                  <DropdownMenuLabel>Show speakers</DropdownMenuLabel>
                  {speakers.map((s) => (
                    <DropdownMenuCheckboxItem
                      key={s.name}
                      checked={!hidden.has(s.name)}
                      onSelect={(e) => e.preventDefault()}
                      onCheckedChange={(on) => setHidden((h) => { const n = new Set(h); if (on) n.delete(s.name); else n.add(s.name); return n; })}
                    >
                      <span className="size-2 rounded-full" style={{ background: speakerColor(s.name) }} />
                      {s.name}
                      <span className="ml-auto pl-3 text-[11px] text-faint">{s.lines}</span>
                    </DropdownMenuCheckboxItem>
                  ))}
                  {hidden.size > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => setHidden(new Set())}>Show everyone</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); jumpTo(); }}>
                <Input icon={<Clock />} className="w-[104px]" placeholder="12:30" aria-label="Jump to time" value={jump} onChange={(e) => setJump(e.target.value)} />
                <Button type="submit" variant="outline" disabled={!jump.trim()}>Jump</Button>
              </form>

              <label className="flex items-center gap-2 text-[12.5px] text-muted">
                <Switch checked={translations} onCheckedChange={setTranslations} aria-label="Show translations" />
                <Languages className="size-3.5" aria-hidden />Translations
              </label>

              <div className="ml-auto flex items-center gap-2">
                <Button variant="outline" icon={<Copy />} onClick={copy} disabled={!visible.length}>Copy</Button>
                {m && <ExportMenu id={m.id} name={meetingTitle(m)} />}
              </div>
            </div>

            <Card>
              {loading || !id ? (
                <SkeletonRows rows={10} />
              ) : segments.length === 0 ? (
                <EmptyState icon={<ScrollText />} title="This meeting has no transcript">Nothing was captured, or the assistant never got into the call.</EmptyState>
              ) : visible.length === 0 ? (
                <EmptyState icon={<SearchX />} title="Every speaker is hidden" action={<Button size="sm" variant="outline" onClick={() => setHidden(new Set())}>Show everyone</Button>} />
              ) : (
                <ol ref={listRef} className="py-1">
                  {visible.map((s, i) => {
                    const prev = visible[i - 1];
                    const cont = prev && prev.speaker === s.speaker && s.offset_s - prev.offset_s < 90;
                    const hitIdx = active && active.seg === s.id ? active.idx : -1;
                    const textHits = countHits(s.text, needle);
                    return (
                      <TranscriptRow key={s.id} s={s} cont={!!cont} needle={needle} flash={flash === s.id}
                        textCurrent={hitIdx >= 0 && hitIdx < textHits ? hitIdx : -1}
                        trCurrent={hitIdx >= textHits ? hitIdx - textHits : -1}
                        showTranslation={translations} botName={m?.bot_name ?? ""} />
                    );
                  })}
                </ol>
              )}
            </Card>
          </div>

          <aside className="space-y-4">
            <Card>
              <CardHeader title="Talk time" description={total ? `${clock(total)} total` : undefined} />
              <ul className="space-y-3 px-4 pb-4">
                {speakers.map((s) => (
                  <li key={s.name}>
                    <div className="mb-1 flex items-center gap-2 text-[12.5px]">
                      <Avatar name={s.name} assistant={segments.some((x) => x.speaker === s.name && x.source === "assistant")} className="size-5 text-[9px]" />
                      <span className="truncate">{s.name}</span>
                      <span className="ml-auto tabular-nums text-muted">{clock(s.seconds)}</span>
                    </div>
                    <Meter value={s.seconds} max={maxSpeaker} tone="violet" />
                  </li>
                ))}
                {!speakers.length && <li className="text-[12.5px] text-muted">No speakers yet.</li>}
              </ul>
            </Card>
            <Card className="p-4 text-[12.5px] text-muted">
              <div className="mb-1.5 font-medium text-fg">Shortcuts</div>
              <p>Enter and Shift+Enter move between search matches. Type a time like 12:30 to jump there.</p>
            </Card>
          </aside>
        </div>
      )}
    </Page>
  );
}

function TranscriptRow({ s, cont, needle, textCurrent, trCurrent, showTranslation, flash, botName }: {
  s: Segment; cont: boolean; needle: string; textCurrent: number; trCurrent: number; showTranslation: boolean; flash: boolean; botName: string;
}) {
  const ai = s.source === "assistant";
  return (
    <li id={`seg-${s.id}`} className={cn("grid grid-cols-[56px_minmax(0,1fr)] gap-3 px-4 transition-colors duration-500", cont ? "pb-1.5 pt-0" : "border-t border-line/60 pb-1.5 pt-3 first:border-t-0", flash && "bg-violet-soft")}>
      <span className="pt-[3px] text-right font-mono text-[11px] tabular-nums text-faint">{clock(s.offset_s)}</span>
      <div className="min-w-0">
        {!cont && (
          <div className="mb-0.5 flex items-center gap-2 text-[12.5px]">
            <span className="font-medium" style={{ color: ai ? "var(--mm-violet)" : speakerColor(s.speaker) }}>{ai ? botName || s.speaker : s.speaker}</span>
            {s.source === "chat" && <span className="inline-flex items-center gap-1 text-[11.5px] text-muted"><MessageSquare className="size-3" />chat</span>}
            {ai && <span className="text-[11.5px] text-muted">assistant</span>}
          </div>
        )}
        <p className="text-[13.5px] leading-relaxed text-fg"><Highlight text={s.text} q={needle} currentIdx={textCurrent} /></p>
        {showTranslation && s.translation && (
          <p className="mt-0.5 flex gap-1.5 text-[12.5px] leading-relaxed text-muted">
            <Languages className="mt-[3px] size-3 shrink-0 text-blue" aria-label="Translation" />
            <span><Highlight text={s.translation} q={needle} currentIdx={trCurrent} /></span>
          </p>
        )}
      </div>
    </li>
  );
}

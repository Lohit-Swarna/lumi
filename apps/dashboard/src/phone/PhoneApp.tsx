/**
 * The phone page: a read-only view of past meetings, opened on a phone's browser on the same network
 * as the computer (docs/architecture/phone.md). Notetaking stays on the computer; this page only reads.
 */
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  FileText,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  ScrollText,
  Search,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Markdown } from "../components/Markdown";
import { Mascot } from "../components/Logo";
import { Avatar, PlatformIcon, speakerColor, StatusBadge } from "../components/meeting-bits";
import { Badge } from "../components/ui/badge";
import { clock, duration, isActive, platformLabel } from "../lib/format";
import { cn } from "../lib/utils";
import { deviceName, forgetPairing, loadPairing, pair, pairingCode, PhoneError, phoneApi, savePairing, UNPAIRED_EVENT, type Pairing } from "./client";
import type { PhoneArtifact, PhoneMeeting, PhoneMeetingCard, PhoneSearchHit } from "./types";

// ------------------------------------------------------------------ routing (#/, #/m/<id>?tab=…&at=…)
interface Route {
  meeting: string | null;
  tab: string;
  at: number | null;
}

export function parseRoute(hash: string): Route {
  const m = /^#\/m\/([A-Za-z0-9_-]{1,64})(?:\?(.*))?$/.exec(hash);
  if (!m) return { meeting: null, tab: "", at: null };
  const q = new URLSearchParams(m[2] ?? "");
  const at = q.get("at");
  return { meeting: m[1], tab: q.get("tab") ?? "", at: at !== null && /^\d+(\.\d+)?$/.test(at) ? Number(at) : null };
}

function useRoute(): [Route, (hash: string) => void] {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((h: string) => {
    window.location.hash = h;
  }, []);
  return [useMemo(() => parseRoute(hash), [hash]), go];
}

function useSystemTheme() {
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    const apply = () => document.documentElement.classList.toggle("light", !!mq?.matches);
    apply();
    mq?.addEventListener?.("change", apply);
    return () => mq?.removeEventListener?.("change", apply);
  }, []);
}

// ------------------------------------------------------------------ small pieces
function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const platformName = (p: string) => (p === "zoom" ? "Zoom" : p === "other" ? "Call" : platformLabel(p));

function meta(m: PhoneMeetingCard): string {
  const parts = [platformName(m.platform)];
  const start = m.started_at ?? m.created_at;
  parts.push(timeLabel(start));
  if (m.started_at && m.ended_at) parts.push(duration(m.started_at, m.ended_at));
  if (m.participants.length) parts.push(`${m.participants.length} ${m.participants.length === 1 ? "person" : "people"}`);
  return parts.join(" · ");
}

function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto flex min-h-full w-full max-w-[640px] flex-col", className)}>{children}</div>;
}

function Centered({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Screen className="items-center justify-center px-7 py-16 text-center">
      <div className="mb-5">{icon}</div>
      <h1 className="text-[20px] font-semibold tracking-[-0.01em] text-fg">{title}</h1>
      <div className="mt-2 max-w-[340px] text-[14.5px] leading-relaxed text-muted">{children}</div>
      {action && <div className="mt-7">{action}</div>}
    </Screen>
  );
}

function BigButton({ children, onClick, tone = "primary" }: { children: ReactNode; onClick: () => void; tone?: "primary" | "quiet" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-11 items-center justify-center gap-2 rounded-md px-5 text-[14.5px] font-medium transition-colors active:scale-[0.98] [&_svg]:size-4",
        tone === "primary" ? "bg-violet text-white" : "border border-line bg-surface-1 text-fg",
      )}
    >
      {children}
    </button>
  );
}

function Section({ icon, title, count, children }: { icon: ReactNode; title: string; count?: number; children: ReactNode }) {
  return (
    <section className="border-t border-line px-4 py-5 first:border-t-0">
      <h2 className="mb-3 flex items-center gap-2 text-[14px] font-medium text-fg [&_svg]:size-4 [&_svg]:text-muted">
        {icon}
        {title}
        {count !== undefined && <span className="text-[12.5px] font-normal text-faint">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

function Skeletons({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 px-4 py-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-[78px] animate-pulse-soft rounded-md bg-surface-2" />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ errors
function ErrorView({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const kind = error instanceof PhoneError ? error.kind : "server";
  if (kind === "clock")
    return (
      <Centered icon={<CircleHelp className="size-10 text-warn" />} title="Check this phone's clock" action={<BigButton onClick={onRetry}><RefreshCw />Try again</BigButton>}>
        The time on this phone and on your computer are more than five minutes apart. Set both to update the time automatically.
      </Centered>
    );
  if (kind === "busy")
    return (
      <Centered icon={<CircleHelp className="size-10 text-warn" />} title="Too many tries" action={<BigButton onClick={onRetry}><RefreshCw />Try again</BigButton>}>
        Lumi paused requests from this phone for a few minutes.
      </Centered>
    );
  if (kind === "offline")
    return (
      <Centered icon={<WifiOff className="size-10 text-muted" />} title="Can't reach your computer" action={<BigButton onClick={onRetry}><RefreshCw />Try again</BigButton>}>
        Make sure your computer is awake, Lumi is open, and this phone is on the same Wi-Fi.
      </Centered>
    );
  return (
    <Centered icon={<CircleHelp className="size-10 text-bad" />} title="Something went wrong" action={<BigButton onClick={onRetry}><RefreshCw />Try again</BigButton>}>
      {error instanceof Error && error.message !== "server" ? error.message : "Lumi on your computer couldn't answer."}
    </Centered>
  );
}

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ data: s.data, loading: true }));
    fn().then(
      (data) => live && setState({ data, loading: false }),
      (error) => live && setState({ error, loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

// ------------------------------------------------------------------ list + search
function MeetingRow({ m, onOpen }: { m: PhoneMeetingCard; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 rounded-md px-3 py-3 text-left active:bg-active">
        <PlatformIcon platform={m.platform} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[15px] font-medium text-fg">{m.title}</span>
            {isActive(m.status) && <StatusBadge status={m.status} />}
          </span>
          <span className="mt-0.5 block text-[12.5px] text-muted">{meta(m)}</span>
          {m.overview && <span className="mt-1.5 line-clamp-2 block text-[13.5px] leading-snug text-muted">{m.overview}</span>}
          {m.open_items > 0 && (
            <Badge tone="amber" className="mt-2">
              <ListChecks />
              {m.open_items} open {m.open_items === 1 ? "item" : "items"}
            </Badge>
          )}
        </span>
        <ChevronRight className="mt-2 size-4 shrink-0 text-faint" aria-hidden />
      </button>
    </li>
  );
}

const KIND_LABEL: Record<PhoneSearchHit["kind"], string> = { notes: "Notes", action_item: "Action item", doc: "Doc", transcript: "Transcript" };
const KIND_TAB: Record<PhoneSearchHit["kind"], string> = { notes: "summary", action_item: "actions", doc: "docs", transcript: "transcript" };

function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
  if (!terms.length) return <>{text}</>;
  const rx = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return (
    <>
      {text.split(rx).map((part, i) =>
        i % 2 ? (
          <mark key={i} className="rounded-[3px] bg-violet-soft px-0.5 text-fg">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function SearchResults({ pairing, query, go }: { pairing: Pairing; query: string; go: (h: string) => void }) {
  const res = useLoad(() => phoneApi.search(pairing, query), [pairing.device, query]);
  if (res.error) return <ErrorView error={res.error} onRetry={res.reload} />;
  if (!res.data) return <Skeletons rows={3} />;
  if (!res.data.results.length)
    return <p className="px-6 py-12 text-center text-[14px] text-muted">Nothing in your meetings matches “{query}”.</p>;
  return (
    <ul className="px-1 py-2" aria-label="Search results">
      {res.data.results.map((h, i) => (
        <li key={i}>
          <button
            type="button"
            onClick={() => go(`#/m/${h.meeting_id}?tab=${KIND_TAB[h.kind]}${h.offset_s !== null ? `&at=${h.offset_s}` : ""}`)}
            className="w-full rounded-md px-3 py-3 text-left active:bg-active"
          >
            <span className="flex items-center gap-2 text-[12.5px] text-muted">
              <Badge>{KIND_LABEL[h.kind]}</Badge>
              <span className="truncate">{h.title}</span>
              {h.date && <span className="ml-auto shrink-0">{dayLabel(h.date)}</span>}
            </span>
            <span className="mt-1.5 block text-[14px] leading-snug text-fg">
              <Highlight text={h.snippet} query={query} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Home({ pairing, go, onForget }: { pairing: Pairing; go: (h: string) => void; onForget: () => void }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);
  const list = useLoad(() => phoneApi.list(pairing), [pairing.device]);
  const groups = useMemo(() => {
    const out: [string, PhoneMeetingCard[]][] = [];
    for (const m of list.data ?? []) {
      const label = dayLabel(m.started_at ?? m.created_at);
      const last = out[out.length - 1];
      if (last && last[0] === label) last[1].push(m);
      else out.push([label, [m]]);
    }
    return out;
  }, [list.data]);

  return (
    <Screen>
      <header className="sticky top-0 z-10 border-b border-line bg-bg/90 px-4 pb-3 pt-[max(14px,env(safe-area-inset-top))] backdrop-blur">
        <div className="mb-3 flex items-center gap-2.5">
          <Mascot className="size-7" state="still" />
          <h1 className="text-[18px] font-semibold tracking-[-0.01em] text-fg">Your meetings</h1>
          <button type="button" onClick={list.reload} aria-label="Refresh" className="ml-auto inline-flex size-9 items-center justify-center rounded-md text-muted active:bg-active">
            <RefreshCw className={cn("size-4", list.loading && "animate-spin")} />
          </button>
        </div>
        <label className="flex h-10 items-center gap-2 rounded-md border border-line bg-surface-1 px-3 focus-within:border-violet">
          <Search className="size-4 text-faint" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            type="search"
            enterKeyHint="search"
            placeholder="Search notes, action items, transcripts"
            aria-label="Search your meetings"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:appearance-none"
          />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="text-faint">
              <X className="size-4" />
            </button>
          )}
        </label>
      </header>

      <main className="flex-1">
        {query ? (
          <SearchResults pairing={pairing} query={query} go={go} />
        ) : list.error ? (
          <ErrorView error={list.error} onRetry={list.reload} />
        ) : !list.data ? (
          <Skeletons />
        ) : !list.data.length ? (
          <Centered icon={<Mascot className="size-14" />} title="No meetings yet">
            Meetings Lumi takes notes in show up here.
          </Centered>
        ) : (
          groups.map(([label, ms]) => (
            <section key={label} className="px-1 pt-3">
              <h2 className="px-3 pb-1 text-[12px] font-medium uppercase tracking-[0.04em] text-faint">{label}</h2>
              <ul>
                {ms.map((m) => (
                  <MeetingRow key={m.id} m={m} onOpen={() => go(`#/m/${m.id}`)} />
                ))}
              </ul>
            </section>
          ))
        )}
      </main>

      <Footer pairing={pairing} onForget={onForget} />
    </Screen>
  );
}

function Footer({ pairing, onForget }: { pairing: Pairing; onForget: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <footer className="mt-8 border-t border-line px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-4 text-[12.5px] leading-relaxed text-faint">
      <p className="flex items-start gap-2">
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>Read-only. Your meetings come straight from Lumi on your computer, encrypted for this phone only.</span>
      </p>
      {asking ? (
        <div className="mt-3 flex items-center gap-3">
          <span className="text-muted">Forget this phone?</span>
          <button type="button" onClick={onForget} className="font-medium text-bad">Forget</button>
          <button type="button" onClick={() => setAsking(false)} className="text-muted">Cancel</button>
        </div>
      ) : (
        <button type="button" onClick={() => setAsking(true)} className="mt-3 text-muted underline-offset-2 active:underline">
          Forget this phone ({pairing.name})
        </button>
      )}
    </footer>
  );
}

// ------------------------------------------------------------------ one meeting
function Bullets({ items, icon }: { items: string[]; icon: ReactNode }) {
  return (
    <ul className="space-y-2.5">
      {items.map((x, i) => (
        <li key={i} className="flex gap-2.5 text-[14.5px] leading-relaxed text-fg [&>span:first-child_svg]:size-4">
          <span className="mt-[3px] shrink-0">{icon}</span>
          <span>{x}</span>
        </li>
      ))}
    </ul>
  );
}

function SummaryTab({ d }: { d: PhoneMeeting }) {
  const s = d.summary;
  if (!s && !d.notes.trim())
    return <p className="px-6 py-12 text-center text-[14px] text-muted">Lumi hasn't written notes for this meeting.</p>;
  return (
    <>
      {s?.overview && (
        <section className="px-4 py-5">
          <p className="text-[15px] leading-relaxed text-fg">{s.overview}</p>
          {!!s.topics?.length && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {s.topics.map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </div>
          )}
        </section>
      )}
      {!!s?.key_points?.length && (
        <Section icon={<Lightbulb />} title="Key points" count={s.key_points.length}>
          <Bullets items={s.key_points} icon={<span className="block size-1.5 translate-y-[6px] rounded-full bg-faint" />} />
        </Section>
      )}
      {!!s?.decisions?.length && (
        <Section icon={<CheckCircle2 />} title="Decisions" count={s.decisions.length}>
          <Bullets items={s.decisions} icon={<CheckCircle2 className="text-ok" />} />
        </Section>
      )}
      {!!s?.open_questions?.length && (
        <Section icon={<CircleHelp />} title="Open questions" count={s.open_questions.length}>
          <Bullets items={s.open_questions} icon={<CircleHelp className="text-warn" />} />
        </Section>
      )}
      {d.notes.trim() && (
        <Section icon={<Sparkles />} title={s ? "Live notes" : "Notes"}>
          <Markdown text={d.notes} className="text-[14.5px]" />
        </Section>
      )}
    </>
  );
}

function ActionsTab({ d }: { d: PhoneMeeting }) {
  if (!d.action_items.length) return <p className="px-6 py-12 text-center text-[14px] text-muted">No action items in this meeting.</p>;
  const open = d.action_items.filter((a) => !a.done);
  const done = d.action_items.filter((a) => a.done);
  const row = (a: PhoneMeeting["action_items"][number], i: number) => (
    <li key={i} className="flex gap-3 border-b border-line px-4 py-3.5 last:border-b-0">
      <span
        aria-label={a.done ? "Done" : "Open"}
        className={cn("mt-[2px] inline-flex size-[18px] shrink-0 items-center justify-center rounded-full border", a.done ? "border-ok bg-ok text-white" : "border-line-strong")}
      >
        {a.done && <CheckCircle2 className="size-[18px]" aria-hidden />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block text-[14.5px] leading-snug", a.done ? "text-faint line-through" : "text-fg")}>{a.text}</span>
        {(a.owner || a.due) && (
          <span className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
            {a.owner && (
              <span className="inline-flex items-center gap-1.5">
                <Avatar name={a.owner} className="size-5 text-[9px]" />
                {a.owner}
              </span>
            )}
            {a.due && <Badge tone={a.done ? "neutral" : "amber"}>{a.due}</Badge>}
          </span>
        )}
      </span>
    </li>
  );
  return (
    <div className="py-2">
      <ul className="mx-4 my-3 rounded-md border border-line bg-surface-1">{open.map(row)}</ul>
      {!!done.length && (
        <>
          <h3 className="px-5 pt-3 text-[12px] font-medium uppercase tracking-[0.04em] text-faint">Done</h3>
          <ul className="mx-4 my-3 rounded-md border border-line bg-surface-1">{done.map(row)}</ul>
        </>
      )}
    </div>
  );
}

function TranscriptTab({ d, at }: { d: PhoneMeeting; at: number | null }) {
  const [filter, setFilter] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  const lines = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return d.segments.filter((s) => s.source !== "assistant" && (!f || `${s.speaker} ${s.text} ${s.translation}`.toLowerCase().includes(f)));
  }, [d.segments, filter]);
  const target = useMemo(() => {
    if (at === null) return null;
    let best: number | null = null;
    for (const s of d.segments) if (s.offset_s <= at + 0.5) best = s.id;
    return best;
  }, [at, d.segments]);
  useEffect(() => {
    if (target === null) return;
    document.getElementById(`seg-${target}`)?.scrollIntoView({ block: "center" });
  }, [target]);
  if (!d.segments.length) return <p className="px-6 py-12 text-center text-[14px] text-muted">No transcript for this meeting.</p>;
  return (
    <div>
      <div className="px-4 pt-4">
        <label className="flex h-10 items-center gap-2 rounded-md border border-line bg-surface-1 px-3 focus-within:border-violet">
          <Search className="size-4 text-faint" aria-hidden />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            type="search"
            placeholder="Find in transcript"
            aria-label="Find in transcript"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:appearance-none"
          />
        </label>
      </div>
      <ol ref={listRef} className="px-4 py-3">
        {lines.map((s, i) => {
          const same = i > 0 && lines[i - 1].speaker === s.speaker && !filter;
          return (
            <li key={s.id} id={`seg-${s.id}`} className={cn("flex scroll-mt-28 gap-3 rounded-sm py-1.5", target === s.id && "bg-violet-soft px-2 -mx-2")}>
              <span className="w-7 shrink-0">{!same && <Avatar name={s.speaker} />}</span>
              <span className="min-w-0 flex-1">
                {!same && (
                  <span className="mb-0.5 flex items-baseline gap-2">
                    <span className="text-[13px] font-medium" style={{ color: speakerColor(s.speaker) }}>{s.speaker}</span>
                    <span className="font-mono text-[11.5px] text-faint">{clock(s.offset_s)}</span>
                    {s.source === "chat" && <Badge className="h-4 text-[10.5px]">chat</Badge>}
                    {s.source === "screen" && <Badge tone="blue" className="h-4 text-[10.5px]">screen</Badge>}
                  </span>
                )}
                <span className="block text-[14.5px] leading-relaxed text-fg">{filter ? <Highlight text={s.text} query={filter} /> : s.text}</span>
                {s.translation && <span className="mt-0.5 block text-[13.5px] italic leading-relaxed text-muted">{s.translation}</span>}
              </span>
            </li>
          );
        })}
        {!lines.length && <li className="py-10 text-center text-[14px] text-muted">No lines match “{filter}”.</li>}
      </ol>
    </div>
  );
}

function ArtifactView({ a }: { a: PhoneArtifact }) {
  if (a.kind === "doc")
    return (
      <Section icon={<FileText />} title={a.title || "Doc"}>
        <Markdown text={a.markdown} className="text-[14.5px]" />
      </Section>
    );
  const groups = a.groups.length ? a.groups : [""];
  return (
    <Section icon={<LayoutGrid />} title={a.title || "Whiteboard"}>
      <div className="space-y-4">
        {groups.map((g) => {
          const notes = a.notes.filter((n) => (n.group || groups[0]) === g);
          if (!notes.length) return null;
          return (
            <div key={g}>
              {g && <h3 className="mb-2 text-[12.5px] font-medium text-muted">{g}</h3>}
              <ul className="grid grid-cols-2 gap-2">
                {notes.map((n, i) => (
                  <li key={i} className="rounded-sm border border-line bg-surface-2 px-3 py-2 text-[13.5px] leading-snug text-fg">{n.text}</li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function AnswersTab({ d }: { d: PhoneMeeting }) {
  return (
    <div className="space-y-3 px-4 py-4">
      {d.answers.map((a) => (
        <article key={a.id} className="rounded-md border border-line bg-surface-1 px-4 py-3.5">
          <p className="text-[13px] text-muted">
            {a.asked_by ? `${a.asked_by} asked` : "Asked"} · {timeLabel(a.created_at)}
          </p>
          <p className="mt-1 text-[14.5px] font-medium leading-snug text-fg">{a.question}</p>
          <div className="mt-2 flex gap-2.5">
            <Avatar name="Lumi" assistant className="size-6 text-[9.5px]" />
            <Markdown text={a.answer} className="min-w-0 flex-1 text-[14.5px]" />
          </div>
        </article>
      ))}
    </div>
  );
}

const TABS = [
  { id: "summary", label: "Summary", icon: Sparkles },
  { id: "actions", label: "Actions", icon: ListChecks },
  { id: "transcript", label: "Transcript", icon: ScrollText },
  { id: "docs", label: "Docs", icon: FileText },
  { id: "answers", label: "Answers", icon: MessageSquare },
] as const;

function MeetingView({ pairing, route, go }: { pairing: Pairing; route: Route; go: (h: string) => void }) {
  const id = route.meeting!;
  const res = useLoad(() => phoneApi.meeting(pairing, id), [pairing.device, id]);
  const d = res.data;
  const counts: Record<string, number> = d
    ? { actions: d.action_items.filter((a) => !a.done).length, transcript: d.segments.length, docs: d.artifacts.length, answers: d.answers.length }
    : {};
  const tabs = TABS.filter((t) => t.id === "summary" || t.id === "actions" || t.id === "transcript" || (counts[t.id] ?? 0) > 0);
  const tab = tabs.some((t) => t.id === route.tab) ? route.tab : "summary";
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);

  return (
    <Screen>
      <header className="sticky top-0 z-10 border-b border-line bg-bg/90 pt-[max(8px,env(safe-area-inset-top))] backdrop-blur">
        <div className="flex items-center gap-1 px-2">
          <button type="button" onClick={() => (window.history.length > 1 ? window.history.back() : go("#/"))} aria-label="Back to meetings" className="inline-flex size-10 items-center justify-center rounded-md text-fg active:bg-active">
            <ArrowLeft className="size-5" />
          </button>
          <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-fg">{d?.meeting.title ?? ""}</p>
          {d && isActive(d.meeting.status) && <StatusBadge status={d.meeting.status} className="mr-2" />}
        </div>
        {d && (
          <nav className="flex gap-1 overflow-x-auto px-3 pb-2 pt-1 [scrollbar-width:none]" aria-label="Sections">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-current={tab === t.id ? "page" : undefined}
                onClick={() => go(`#/m/${id}?tab=${t.id}`)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium [&_svg]:size-3.5",
                  tab === t.id ? "bg-fg text-bg" : "bg-surface-2 text-muted",
                )}
              >
                <t.icon aria-hidden />
                {t.label}
                {!!counts[t.id] && t.id !== "transcript" && <span className={cn("text-[11.5px]", tab === t.id ? "opacity-70" : "text-faint")}>{counts[t.id]}</span>}
              </button>
            ))}
          </nav>
        )}
      </header>

      {res.error ? (
        <ErrorView error={res.error} onRetry={res.reload} />
      ) : !d ? (
        <Skeletons rows={4} />
      ) : (
        <main className="flex-1 pb-10">
          {tab === "summary" && (
            <div className="px-4 pb-1 pt-5">
              <p className="flex items-center gap-1.5 text-[12.5px] text-muted">
                <Sparkles className="size-3.5 text-violet" aria-hidden />
                Minutes written by Lumi
              </p>
              <h1 className="mt-1 text-[21px] font-semibold leading-tight tracking-[-0.015em] text-fg">{d.meeting.title}</h1>
              <p className="mt-1 text-[13px] text-muted">
                {dayLabel(d.meeting.started_at ?? d.meeting.created_at)} · {meta(d.meeting)}
              </p>
              {!!d.meeting.participants.length && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {d.meeting.participants.slice(0, 8).map((p) => (
                    <span key={p} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 py-0.5 pl-0.5 pr-2.5 text-[12.5px] text-muted">
                      <Avatar name={p} className="size-5 text-[9px]" />
                      {p}
                    </span>
                  ))}
                  {d.meeting.participants.length > 8 && <span className="px-1 text-[12.5px] text-faint">+{d.meeting.participants.length - 8}</span>}
                </div>
              )}
            </div>
          )}
          {tab === "summary" && <SummaryTab d={d} />}
          {tab === "actions" && <ActionsTab d={d} />}
          {tab === "transcript" && <TranscriptTab d={d} at={route.at} />}
          {tab === "docs" && d.artifacts.map((a) => <ArtifactView key={a.id} a={a} />)}
          {tab === "answers" && <AnswersTab d={d} />}
        </main>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ the app
type Phase = { kind: "ready"; pairing: Pairing } | { kind: "pairing" } | { kind: "welcome"; note?: "removed" | "expired" | "forgotten" } | { kind: "pair-error"; error: unknown };

function firstPhase(): Phase {
  const code = pairingCode(window.location.hash);
  if (code) return { kind: "pairing" };
  const p = loadPairing();
  return p ? { kind: "ready", pairing: p } : { kind: "welcome" };
}

export function PhoneApp() {
  useSystemTheme();
  const [phase, setPhase] = useState<Phase>(firstPhase);
  const [route, go] = useRoute();

  const runPairing = useCallback(() => {
    const code = pairingCode(window.location.hash);
    if (!code) return;
    setPhase({ kind: "pairing" });
    pair(code, deviceName()).then(
      (p) => {
        savePairing(p);
        // The one-time code is used up; keep it out of the address bar and history.
        window.history.replaceState(null, "", window.location.pathname + "#/");
        setPhase({ kind: "ready", pairing: p });
      },
      (error) => {
        if (error instanceof PhoneError && error.kind === "expired") {
          window.history.replaceState(null, "", window.location.pathname + "#/");
          const existing = loadPairing();
          setPhase(existing ? { kind: "ready", pairing: existing } : { kind: "welcome", note: "expired" });
        } else setPhase({ kind: "pair-error", error });
      },
    );
  }, []);

  const started = useRef(false);
  useEffect(() => {
    // Once only: the code works once (React's development mode runs effects twice).
    if (phase.kind === "pairing" && !started.current) {
      started.current = true;
      runPairing();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A request answered "unpaired": this phone was removed on the computer (client.ts sends the event).
  useEffect(() => {
    const on = () => {
      forgetPairing();
      setPhase({ kind: "welcome", note: "removed" });
    };
    window.addEventListener(UNPAIRED_EVENT, on);
    return () => window.removeEventListener(UNPAIRED_EVENT, on);
  }, []);

  const forget = () => {
    forgetPairing();
    setPhase({ kind: "welcome", note: "forgotten" });
  };

  if (phase.kind === "pairing")
    return (
      <Centered icon={<Loader2 className="size-9 animate-spin text-violet" />} title="Connecting to your computer">
        Setting up a private link between this phone and Lumi.
      </Centered>
    );
  if (phase.kind === "pair-error") return <ErrorView error={phase.error} onRetry={runPairing} />;
  if (phase.kind === "welcome") {
    const title = phase.note === "removed" ? "This phone was removed" : phase.note === "expired" ? "That code has expired" : "Read your meetings on this phone";
    return (
      <Centered icon={<Mascot className="size-16" state={phase.note ? "still" : "idle"} />} title={title}>
        {phase.note === "removed" && <p className="mb-3">Lumi on your computer no longer lets this phone read meetings.</p>}
        {phase.note === "expired" && <p className="mb-3">Each code works once, for five minutes.</p>}
        <p>
          On your computer, open Lumi, go to <strong className="font-medium text-fg">Settings › Phone</strong>, and scan the code with this phone's camera.
        </p>
        <p className="mt-4 text-[13px] text-faint">Your phone and computer need to be on the same Wi-Fi.</p>
      </Centered>
    );
  }
  return route.meeting ? <MeetingView pairing={phase.pairing} route={route} go={go} /> : <Home pairing={phase.pairing} go={go} onForget={forget} />;
}

import { Fragment, useMemo, useState } from "react";
import { ArrowUpRight, Check, Languages, MessageSquare, MessageSquareText, Monitor, ShieldCheck, Volume2, X } from "lucide-react";
import { Button, ICON_SM, Spinner, cx } from "../ui/components";
import { splitCitations } from "../shared/protocol";
import type { Feed, Pending } from "../shared/feed";
import type { Interaction, Segment, Source } from "../shared/types";
import { sendToWorker } from "../shared/messages";

const SPEAKER_TONES = ["text-violet", "text-blue", "text-ok", "text-warn"];

function speakerTone(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return SPEAKER_TONES[h % SPEAKER_TONES.length];
}

export function formatOffset(s?: number): string {
  if (s === undefined || s === null || !isFinite(s)) return "";
  const t = Math.max(0, Math.floor(s));
  const m = Math.floor(t / 60);
  return `${String(m).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

function openUrl(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") void chrome.tabs.create({ url: u.toString() });
  } catch {
    /* not a URL */
  }
}

function domainOf(s: Source): string {
  if (s.domain) return s.domain;
  try {
    return new URL(s.url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function SegmentRow({ seg, showHeader }: { seg: Segment; showHeader: boolean }) {
  if (seg.source === "screen") {
    // a description of the shared screen, styled apart from what people said
    return (
      <div className="mm-fade-in my-2 rounded-md border border-blue/25 bg-blue/[0.06] px-3 py-2" data-source="screen" data-meeting-content>
        <div className="mb-0.5 flex items-baseline gap-2">
          <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-blue">
            <Monitor size={11} strokeWidth={2} /> On the screen
          </span>
          <span className="font-mono text-[10.5px] tabular-nums text-faint">{formatOffset(seg.offset_s)}</span>
        </div>
        <p className="text-[12.5px] leading-[1.5] text-fg/90">{seg.text}</p>
      </div>
    );
  }
  const speaker = seg.speaker || (seg.source === "chat" ? "Chat" : "Speaker");
  return (
    <div className={cx("mm-fade-in", showHeader ? "pt-3" : "pt-1")} data-meeting-content>
      {showHeader && (
        <div className="mb-0.5 flex items-baseline gap-2">
          <span className={cx("text-[12px] font-medium", speakerTone(speaker))}>{speaker}</span>
          {seg.source === "chat" && (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-faint">
              <MessageSquare size={10} strokeWidth={2} /> chat
            </span>
          )}
          <span className="font-mono text-[10.5px] tabular-nums text-faint">{formatOffset(seg.offset_s)}</span>
        </div>
      )}
      <p className="text-[13px] leading-[1.55] text-fg/90">{seg.text}</p>
      {seg.translation && (
        <p className="mt-0.5 flex gap-1.5 text-[12.5px] leading-[1.5] text-blue">
          <Languages size={12} strokeWidth={1.75} className="mt-[3px] shrink-0 opacity-80" />
          <span>{seg.translation}</span>
        </p>
      )}
    </div>
  );
}

function AnswerText({ answer, sources, onCite }: { answer: string; sources: Source[]; onCite: (i: number) => void }) {
  const parts = useMemo(() => splitCitations(answer), [answer]);
  const known = new Set(sources.map((s) => s.index));
  return (
    <p className="whitespace-pre-wrap text-[13px] leading-[1.6] text-fg">
      {parts.map((p, i) =>
        p.kind === "text" ? (
          <Fragment key={i}>{p.text}</Fragment>
        ) : (
          <button
            key={i}
            onClick={() => onCite(p.index)}
            disabled={!known.has(p.index)}
            className="mx-[1px] inline-flex h-[15px] min-w-[15px] translate-y-[-1px] items-center justify-center rounded-[4px] bg-violet-soft px-1 align-middle font-mono text-[10px] font-medium text-violet transition-colors mm-ease hover:enabled:bg-violet hover:enabled:text-white disabled:opacity-50"
            aria-label={`Source ${p.index}`}
          >
            {p.index}
          </button>
        ),
      )}
    </p>
  );
}

const STATUS_LABEL: Record<Interaction["status"], { text: string; cls: string }> = {
  suggested: { text: "Suggestion", cls: "bg-violet-soft text-violet" },
  approved: { text: "Approved", cls: "bg-ok/10 text-ok" },
  dismissed: { text: "Dismissed", cls: "bg-surface-3 text-faint" },
  answered: { text: "Answered", cls: "bg-surface-3 text-muted" },
};

export function InteractionCard({ it, botName }: { it: Interaction; botName: string }) {
  const [highlight, setHighlight] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const sources = (it.sources ?? []).slice().sort((a, b) => a.index - b.index);
  const st = STATUS_LABEL[it.status] ?? STATUS_LABEL.answered;
  const asker = it.asked_by || (it.channel === "extension" ? "You" : "");

  function cite(i: number) {
    const s = sources.find((x) => x.index === i);
    setHighlight(i);
    if (s) openUrl(s.url);
  }

  async function act(kind: "chat" | "voice" | "dismiss") {
    setBusy(kind);
    try {
      if (kind === "dismiss") await sendToWorker({ target: "sw", kind: "session/dismiss", interactionId: it.id });
      else await sendToWorker({ target: "sw", kind: "session/approve", interactionId: it.id, chat: kind === "chat", voice: kind === "voice" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article
      data-meeting-content
      className={cx(
        "mm-fade-in my-3 rounded-md border bg-surface-1",
        it.status === "suggested" ? "border-violet/30 shadow-[0_0_0_3px_var(--mm-violet-soft)]" : "border-line",
        it.status === "dismissed" && "opacity-60",
      )}
    >
      <div className="border-b border-line px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
            <MessageSquareText size={12} strokeWidth={1.75} />
            {asker ? `${asker} asked` : "Question"}
            {it.channel && it.channel !== "extension" && <span className="text-faint">· {it.channel}</span>}
          </span>
          <span className={cx("rounded-[4px] px-1.5 py-[1px] text-[10.5px] font-medium", st.cls)}>{st.text}</span>
        </div>
        <div className="mt-1 text-[13px] font-medium leading-[1.45] text-fg">{it.question}</div>
      </div>
      <div className="px-3 py-2.5">
        <div className="mb-1 text-[11px] font-medium text-violet">{botName}</div>
        <AnswerText answer={it.answer} sources={sources} onCite={cite} />
        {sources.length > 0 && (
          <ol className="mt-2.5 space-y-0.5 border-t border-line pt-2">
            {sources.map((s) => (
              <li key={s.index}>
                <a
                  href={s.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={cx(
                    "group flex items-center gap-2 rounded-sm px-1 py-1 transition-colors mm-ease hover:bg-surface-2",
                    highlight === s.index && "bg-violet-soft",
                  )}
                >
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] border border-line font-mono text-[10px] text-muted">{s.index}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-fg/90">{s.title || s.url}</span>
                  <span className="shrink-0 text-[11px] text-faint">{domainOf(s)}</span>
                  <ArrowUpRight size={12} strokeWidth={1.75} className="shrink-0 text-faint opacity-0 group-hover:opacity-100" />
                </a>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-2 flex items-center gap-3 text-[11px] text-faint">
          {it.grounded && (
            <span className="inline-flex items-center gap-1 text-ok/90">
              <ShieldCheck size={11} strokeWidth={2} /> Every fact cited
            </span>
          )}
          {it.used_search && <span>Web search</span>}
          {typeof it.latency_ms === "number" && <span className="tabular-nums">{(it.latency_ms / 1000).toFixed(1)} s</span>}
        </div>
      </div>
      {it.status === "suggested" && (
        <div className="flex items-center gap-1.5 border-t border-line px-3 py-2">
          <Button variant="primary" size="sm" disabled={!!busy} onClick={() => act("chat")}>
            {busy === "chat" ? <Spinner size={11} /> : <MessageSquare {...ICON_SM} size={13} />}
            Post in chat
          </Button>
          <Button size="sm" disabled={!!busy} onClick={() => act("voice")} title="Speak the answer (plays for you; into the call only if that experimental option is on)">
            {busy === "voice" ? <Spinner size={11} /> : <Volume2 {...ICON_SM} size={13} />}
            Speak
          </Button>
          <Button variant="ghost" size="sm" className="ml-auto" disabled={!!busy} onClick={() => act("dismiss")}>
            <X {...ICON_SM} size={13} />
            Dismiss
          </Button>
        </div>
      )}
      {it.status === "approved" && (
        <div className="flex items-center gap-1.5 border-t border-line px-3 py-1.5 text-[11.5px] text-ok/90">
          <Check size={12} strokeWidth={2} /> Sent to the meeting
        </div>
      )}
    </article>
  );
}

export function PendingCard({ p, botName }: { p: Pending; botName: string }) {
  return (
    <div className="mm-fade-in my-3 rounded-md border border-dashed border-line-strong bg-surface-1/60 px-3 py-2.5" data-meeting-content>
      <div className="flex items-center gap-2">
        <Spinner size={13} />
        <span className="mm-shimmer text-[12.5px] font-medium">{botName} is researching...</span>
      </div>
      <div className="mt-1 text-[12.5px] leading-[1.45] text-fg/90">{p.question}</div>
      {p.stage && <div className="mt-1 font-mono text-[10.5px] text-faint">{p.stage}</div>}
    </div>
  );
}

export type Filter = "all" | "transcript" | "assistant";

export function TimelineItems({ feed, filter, botName }: { feed: Feed; filter: Filter; botName: string }) {
  const segById = useMemo(() => new Map(feed.segments.map((s) => [s.id, s])), [feed.segments]);
  const itById = useMemo(() => new Map(feed.interactions.map((i) => [i.id, i])), [feed.interactions]);
  let lastSpeaker: string | null = null;
  const out: React.ReactNode[] = [];
  for (const key of feed.order) {
    const [kind, raw] = [key[0], Number(key.slice(2))];
    if (kind === "s") {
      if (filter === "assistant") continue;
      const seg = segById.get(raw);
      if (!seg) continue;
      const speaker = `${seg.speaker ?? ""}|${seg.source ?? ""}`;
      out.push(<SegmentRow key={key} seg={seg} showHeader={speaker !== lastSpeaker} />);
      lastSpeaker = speaker;
    } else {
      if (filter === "transcript") continue;
      const it = itById.get(raw);
      if (!it) continue;
      out.push(<InteractionCard key={key} it={it} botName={botName} />);
      lastSpeaker = null;
    }
  }
  return <>{out}</>;
}

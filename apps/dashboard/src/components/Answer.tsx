import { ExternalLink, Globe, Lightbulb, MessageSquare, Mic, Puzzle, ShieldCheck, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { parseAnswer, type AnswerSentence } from "../lib/citations";
import { ms, timeOfDay } from "../lib/format";
import type { Interaction, Source } from "../lib/types";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Tooltip } from "./ui/tooltip";

function CiteChip({ index, source, active, onHover }: { index: number; source?: Source; active?: boolean; onHover?: (i: number | null) => void }) {
  const chip = (
    <a
      href={source?.url}
      target="_blank"
      rel="noreferrer noopener"
      data-cite={index}
      onMouseEnter={() => onHover?.(index)}
      onMouseLeave={() => onHover?.(null)}
      onFocus={() => onHover?.(index)}
      onBlur={() => onHover?.(null)}
      aria-label={source ? `Source ${index}: ${source.title}` : `Source ${index}`}
      className={cn(
        "mx-[1px] inline-flex h-[16px] min-w-[16px] -translate-y-[1px] items-center justify-center rounded-[4px] px-1 align-middle font-mono text-[10px] font-semibold leading-none no-underline transition-colors",
        active ? "bg-violet-strong text-white" : "bg-violet-soft text-violet hover:bg-violet-strong hover:text-white",
        !source && "pointer-events-none opacity-50",
      )}
    >
      {index}
    </a>
  );
  if (!source) return chip;
  return (
    <Tooltip
      content={
        <span className="block">
          <span className="block font-medium">{source.title}</span>
          <span className="block text-muted">{source.domain}</span>
        </span>
      }
    >
      {chip}
    </Tooltip>
  );
}

function SentenceView({ s, byIndex, active, onHover }: { s: AnswerSentence; byIndex: Map<number, Source>; active: number | null; onHover?: (i: number | null) => void }) {
  const lit = active !== null && s.citations.includes(active);
  return (
    <span
      data-kind={s.kind}
      className={cn(
        s.kind === "fact" && "decoration-[color-mix(in_oklab,var(--mm-violet)_45%,transparent)] decoration-dotted underline-offset-[3px] [text-decoration-line:underline] [text-decoration-thickness:1px]",
        lit && "rounded-[3px] bg-violet-soft",
      )}
    >
      {s.parts.map((p, i) =>
        p.type === "text" ? <span key={i}>{p.text}</span> : <CiteChip key={i} index={p.index} source={byIndex.get(p.index)} active={active === p.index} onHover={onHover} />,
      )}{" "}
    </span>
  );
}

/**
 * Renders an answer with numbered, clickable citations. Cited sentences are retrieved facts (dotted underline);
 * "My take:" sentences are the model's interpretation and sit in a separate, labelled block.
 */
export function AnswerText({ answer, sources, active = null, onHover, className }: { answer: string; sources: Source[]; active?: number | null; onHover?: (i: number | null) => void; className?: string }) {
  const byIndex = new Map(sources.map((s) => [s.index, s]));
  const paragraphs = parseAnswer(answer);
  return (
    <div className={cn("space-y-2 text-[13.5px] leading-[1.65] text-fg", className)}>
      {paragraphs.map((sentences, pi) => {
        // Group consecutive sentences by "take" vs not, so interpretation renders as its own block.
        const groups: { take: boolean; items: AnswerSentence[] }[] = [];
        for (const s of sentences) {
          const take = s.kind === "take";
          const last = groups[groups.length - 1];
          if (last && last.take === take) last.items.push(s);
          else groups.push({ take, items: [s] });
        }
        return (
          <div key={pi} className="space-y-2">
            {groups.map((g, gi) =>
              g.take ? (
                <div key={gi} data-testid="my-take" className="rounded-sm border-l-2 border-blue/60 bg-blue-soft py-1.5 pl-3 pr-2 text-[13px] text-fg/85">
                  <span className="mr-1.5 inline-flex items-center gap-1 align-[1px] text-[11px] font-semibold uppercase tracking-wide text-blue">
                    <Lightbulb className="size-3" aria-hidden />My take
                  </span>
                  {g.items.map((s, i) => <SentenceView key={i} s={s} byIndex={byIndex} active={active} onHover={onHover} />)}
                </div>
              ) : (
                <p key={gi}>{g.items.map((s, i) => <SentenceView key={i} s={s} byIndex={byIndex} active={active} onHover={onHover} />)}</p>
              ),
            )}
          </div>
        );
      })}
    </div>
  );
}

export function SourceList({ sources, active = null, onHover, compact, cited }: { sources: Source[]; active?: number | null; onHover?: (i: number | null) => void; compact?: boolean; cited?: number[] }) {
  if (!sources.length) return null;
  return (
    <ol className="space-y-1">
      {sources.map((s) => {
        const used = !cited || cited.includes(s.index);
        return (
          <li key={`${s.index}-${s.url}`}>
            <a
              href={s.url}
              target="_blank"
              rel="noreferrer noopener"
              onMouseEnter={() => onHover?.(s.index)}
              onMouseLeave={() => onHover?.(null)}
              className={cn(
                "group flex items-start gap-2.5 rounded-sm border border-transparent px-2 py-1.5 transition-colors hover:border-line hover:bg-hover",
                active === s.index && "border-line-strong bg-hover",
                !used && "opacity-60",
              )}
            >
              <span className={cn("mt-[2px] inline-flex size-[18px] shrink-0 items-center justify-center rounded-[4px] font-mono text-[10.5px] font-semibold", active === s.index ? "bg-violet-strong text-white" : "bg-violet-soft text-violet")}>{s.index}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[12.5px] font-medium text-fg group-hover:underline">{s.title}</span>
                  <ExternalLink className="size-3 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                </span>
                <span className="mt-0.5 flex items-center gap-2 text-[11.5px] text-muted">
                  <span className="truncate">{s.domain}</span>
                  {typeof s.score === "number" && (
                    <span className="inline-flex items-center gap-1 tabular-nums" title="Relevance score">
                      <span className="h-1 w-10 overflow-hidden rounded-full bg-surface-3"><span className="block h-full rounded-full bg-violet/70" style={{ width: `${Math.round(s.score * 100)}%` }} /></span>
                      {s.score.toFixed(2)}
                    </span>
                  )}
                </span>
                {!compact && s.snippet && <span className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted">{s.snippet}</span>}
              </span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

const channelIcon: Record<string, ReactNode> = {
  voice: <Mic />,
  chat: <MessageSquare />,
  extension: <Puzzle />,
  dashboard: <Sparkles />,
};

export function InteractionMeta({ it, className }: { it: Interaction; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted [&_svg]:size-3.5", className)}>
      <span className="inline-flex items-center gap-1">{channelIcon[it.channel] ?? <MessageSquare />}{it.asked_by || it.channel}</span>
      <span className="text-faint">·</span>
      <span className="tabular-nums">{timeOfDay(it.created_at)}</span>
      {it.used_search && <Badge tone="blue"><Globe />Web</Badge>}
      {it.grounded && <Badge tone="green" title="Every factual sentence carries a citation"><ShieldCheck />Grounded</Badge>}
      {it.latency_ms > 0 && <span className="ml-auto tabular-nums text-faint">{ms(it.latency_ms)}</span>}
    </div>
  );
}

/** A full answer: question, meta, cited answer and its sources. */
export function AnswerCard({ it, footer, className, defaultSourcesOpen = true }: { it: Interaction; footer?: ReactNode; className?: string; defaultSourcesOpen?: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const [open, setOpen] = useState(defaultSourcesOpen);
  return (
    <article className={cn("rounded-md border border-line bg-surface-1 p-4", className)}>
      <InteractionMeta it={it} />
      <h3 className="mt-2 text-[13.5px] font-medium leading-snug text-fg">{it.question}</h3>
      <AnswerText className="mt-2" answer={it.answer} sources={it.sources} active={active} onHover={setActive} />
      {it.sources.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          <button type="button" onClick={() => setOpen(!open)} className="mb-1 text-[11.5px] font-medium text-muted hover:text-fg" aria-expanded={open}>
            {open ? "Hide" : "Show"} {it.sources.length} source{it.sources.length === 1 ? "" : "s"}
          </button>
          {open && <SourceList sources={it.sources} active={active} onHover={setActive} compact />}
        </div>
      )}
      {footer}
    </article>
  );
}

export function CitationLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted", className)}>
      <span className="inline-flex items-center gap-1.5">
        <span className="underline decoration-[color-mix(in_oklab,var(--mm-violet)_45%,transparent)] decoration-dotted underline-offset-[3px]">Retrieved</span>
        <span className="inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-[3px] bg-violet-soft px-0.5 font-mono text-[9.5px] font-semibold text-violet">1</span>
        cited fact
      </span>
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-0.5 rounded bg-blue/60" />My take: interpretation</span>
    </div>
  );
}

import { ExternalLink } from "lucide-react";
import { cn } from "../lib/cn";
import { parseCitations } from "./script";

/** Answer text with [n] markers rendered as buttons that jump to source n. */
export function CitedText({
  text,
  onCite,
  available,
}: {
  text: string;
  onCite: (n: number) => void;
  available: number[];
}) {
  return (
    <>
      {parseCitations(text).map((p, i, all) =>
        p.kind === "text" ? (
          // keep a citation on the same line as the word before it
          <span key={i}>{all[i + 1]?.kind === "cite" ? p.text.replace(/\s+$/, "\u00a0") : p.text}</span>
        ) : available.includes(p.n) ? (
          <button
            key={i}
            type="button"
            onClick={() => onCite(p.n)}
            aria-label={`Source ${p.n}`}
            className="mx-[1px] inline-flex h-[18px] min-w-[18px] -translate-y-[2px] items-center justify-center rounded-[4px] bg-violet-soft px-1 align-middle font-mono text-[10.5px] font-medium text-violet transition-colors duration-150 hover:bg-violet hover:text-bg"
          >
            {p.n}
          </button>
        ) : (
          <span key={i} className="font-mono text-[11px] text-faint">
            [{p.n}]
          </span>
        ),
      )}
    </>
  );
}

export interface SourceLike {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  score: number | null;
}

export function SourceCard({ source, selected }: { source: SourceLike; selected: boolean }) {
  const body = (
    <>
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] font-mono text-[10.5px] transition-colors duration-200",
            selected ? "bg-violet text-bg" : "bg-violet-soft text-violet",
          )}
        >
          {source.index}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13.5px] font-medium text-fg">{source.title}</span>
            {source.url && <ExternalLink size={12} strokeWidth={1.75} className="shrink-0 text-faint" aria-hidden />}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-faint">
            <span className="truncate">{source.domain}</span>
            {source.score !== null && <span className="font-mono">score {source.score.toFixed(2)}</span>}
          </div>
          {source.snippet && <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted">{source.snippet}</p>}
        </div>
      </div>
    </>
  );
  const cls = cn(
    "block rounded-md border p-3 transition-[border-color,background-color,box-shadow] duration-200 outline-none",
    selected ? "border-violet/60 bg-violet-soft shadow-[0_0_0_3px_var(--mm-violet-soft)]" : "border-line hover:border-line-strong",
  );
  return source.url ? (
    <a
      data-source={source.index}
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cls}
      aria-label={`Source ${source.index}: ${source.title}, ${source.domain} (opens in a new tab)`}
    >
      {body}
    </a>
  ) : (
    <div data-source={source.index} tabIndex={-1} className={cls}>
      {body}
    </div>
  );
}

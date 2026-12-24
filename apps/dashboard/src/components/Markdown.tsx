import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { parseMarkdown, type Inline } from "../lib/markdown";
import { cn } from "../lib/utils";

function InlineView({ inline }: { inline: Inline[] }) {
  return (
    <>
      {inline.map((x, i) => {
        switch (x.t) {
          case "text":
            return <Fragment key={i}>{x.v}</Fragment>;
          case "code":
            return <code key={i} className="rounded-[4px] bg-surface-3 px-1 py-px font-mono text-[0.88em]">{x.v}</code>;
          case "b":
            return <strong key={i} className="font-semibold text-fg"><InlineView inline={x.c} /></strong>;
          case "i":
            return <em key={i}><InlineView inline={x.c} /></em>;
          case "link":
            return x.href.startsWith("/") ? (
              <Link key={i} to={x.href} className="text-violet underline-offset-2 hover:underline"><InlineView inline={x.c} /></Link>
            ) : (
              <a key={i} href={x.href} target="_blank" rel="noreferrer noopener" className="text-violet underline-offset-2 hover:underline"><InlineView inline={x.c} /></a>
            );
        }
      })}
    </>
  );
}

const H = ["text-[17px] font-semibold tracking-[-0.01em]", "text-[15px] font-semibold", "text-[13.5px] font-semibold", "text-[13px] font-semibold text-muted"];

/** Renders markdown safely as React elements (no raw HTML). */
export function Markdown({ text, className, empty }: { text: string; className?: string; empty?: ReactNode }) {
  const blocks = parseMarkdown(text);
  if (!blocks.length) return <>{empty ?? null}</>;
  return (
    <div className={cn("space-y-2.5 text-[13.5px] leading-relaxed text-fg", className)}>
      {blocks.map((b, i) => {
        switch (b.type) {
          case "h": {
            const Tag = `h${Math.min(6, b.level + 1)}` as "h2";
            return <Tag key={i} className={cn(H[Math.min(3, b.level - 1)], i > 0 && "pt-2")}><InlineView inline={b.inline} /></Tag>;
          }
          case "p":
            return <p key={i}><InlineView inline={b.inline} /></p>;
          case "quote":
            return <blockquote key={i} className="border-l-2 border-line-strong pl-3 text-muted"><InlineView inline={b.inline} /></blockquote>;
          case "code":
            return <pre key={i} className="scroll-thin overflow-x-auto rounded-sm bg-surface-2 p-3 font-mono text-[12px]"><code>{b.text}</code></pre>;
          case "hr":
            return <hr key={i} className="border-line" />;
          case "ul":
          case "ol": {
            const Tag = b.type;
            return (
              <Tag key={i} className={cn("space-y-1", b.type === "ol" ? "list-decimal pl-5" : "pl-0")}>
                {b.items.map((it, j) => (
                  <li key={j} className={cn(b.type === "ul" && "flex gap-2.5")}>
                    {b.type === "ul" &&
                      (it.checked === null ? (
                        <span className="mt-[9px] size-1 shrink-0 rounded-full bg-faint" aria-hidden />
                      ) : (
                        <input type="checkbox" checked={it.checked} readOnly disabled className="mt-[5px] size-3.5 shrink-0 accent-[var(--mm-violet-strong)]" aria-label={it.checked ? "Done" : "Not done"} />
                      ))}
                    <span className={cn("min-w-0", it.checked && "text-muted line-through")}><InlineView inline={it.inline} /></span>
                  </li>
                ))}
              </Tag>
            );
          }
        }
      })}
    </div>
  );
}

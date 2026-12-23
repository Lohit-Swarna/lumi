import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers without the async clipboard API or without permission.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1600);
        }
      }}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-sm border border-line bg-surface-2 px-2 text-xs text-muted",
        "transition-colors duration-150 hover:border-line-strong hover:text-fg",
        className,
      )}
      aria-label={copied ? "Copied to clipboard" : `${label} to clipboard`}
    >
      {copied ? <Check size={13} strokeWidth={2} className="text-ok" /> : <Copy size={13} strokeWidth={1.75} />}
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </button>
  );
}

export interface CodeLine {
  /** a shell command (rendered with a prompt) or a comment */
  text: string;
  kind?: "cmd" | "comment" | "out";
}

/** A terminal-like code block. Copy copies only the commands, without prompts or comments. */
export function CodeBlock({ title, lines, className }: { title: string; lines: CodeLine[]; className?: string }) {
  const commands = lines.filter((l) => (l.kind ?? "cmd") === "cmd").map((l) => l.text).join("\n");
  return (
    <div className={cn("overflow-hidden rounded-lg border border-line bg-surface-1", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
        <span className="truncate font-mono text-xs text-muted">{title}</span>
        <CopyButton text={commands} />
      </div>
      <pre className="scrollbar-thin overflow-x-auto px-4 py-4 text-[13px] leading-6">
        <code>
          {lines.map((l, i) => {
            const kind = l.kind ?? "cmd";
            return (
              <span key={i} className="block whitespace-pre">
                {kind === "cmd" && (
                  <span aria-hidden className="mr-3 text-faint select-none">
                    $
                  </span>
                )}
                <span className={kind === "comment" ? "text-faint" : kind === "out" ? "text-muted" : "text-fg"}>
                  {l.text}
                </span>
              </span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

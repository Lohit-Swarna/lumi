// Rendering of answers with [n] citation markers (pure).
import { esc } from "./tauri";
import { domainOf } from "./format";
import type { Answer, Source } from "./types";

/** HTML of an answer: escaped text, `[n]` markers as small superscripts, "My take:" emphasised. */
export function answerHtml(a: Answer): string {
  const text = esc(a.answer ?? "");
  return text
    .replace(/\[(\d{1,2})\]/g, '<sup class="cite">$1</sup>')
    .replace(/(^|\s)My take:/g, "$1<em>My take:</em>")
    .replace(/\n/g, "<br>");
}

/** Unique sources that the answer cites (or all of them when none is cited). */
export function citedSources(a: Answer): Source[] {
  const all = (a.sources ?? []).filter((s) => s && (s.url || s.domain));
  const cited = new Set(Array.from((a.answer ?? "").matchAll(/\[(\d{1,2})\]/g)).map((m) => Number(m[1])));
  const list = cited.size ? all.filter((s) => cited.has(s.index)) : all;
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = s.url ?? s.domain ?? "";
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function sourceLabel(s: Source): string {
  return s.domain || domainOf(s.url) || s.title || "source";
}

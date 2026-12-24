/**
 * A small, safe markdown reader for notes and docs (headings, paragraphs, lists, task boxes, quotes, rules,
 * code, bold, italic, inline code and links). It builds a tiny tree that is rendered as React elements
 * (components/Markdown.tsx) or as escaped HTML for exports. Raw HTML in the text is never interpreted.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; c: Inline[] }
  | { t: "i"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] };

export interface ListItem {
  inline: Inline[];
  /** null: a plain bullet; true/false: a task box. */
  checked: boolean | null;
}

export type Block =
  | { type: "h"; level: number; inline: Inline[] }
  | { type: "p"; inline: Inline[] }
  | { type: "ul"; items: ListItem[] }
  | { type: "ol"; items: ListItem[] }
  | { type: "quote"; inline: Inline[] }
  | { type: "code"; text: string }
  | { type: "hr" };

const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\s][^*\n]*\*)|((?<![\w])_[^_\s][^_\n]*_(?![\w]))|(\[[^\]\n]+\]\([^)\s]+\))/;

/** Only web, mail and in-app links are kept as links. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^(https?:\/\/|mailto:)/i.test(h)) return h;
  if (h.startsWith("/") && !h.startsWith("//")) return h;
  return null;
}

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let rest = src;
  const text = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === "text") last.v += v;
    else out.push({ t: "text", v });
  };
  while (rest) {
    const m = rest.match(INLINE);
    if (!m || m.index === undefined) {
      text(rest);
      break;
    }
    text(rest.slice(0, m.index));
    const tok = m[0];
    if (m[1]) out.push({ t: "code", v: tok.slice(1, -1) });
    else if (m[2] || m[3]) out.push({ t: "b", c: parseInline(tok.slice(2, -2)) });
    else if (m[4] || m[5]) out.push({ t: "i", c: parseInline(tok.slice(1, -1)) });
    else {
      const lm = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)!;
      const href = safeHref(lm[2]);
      if (href) out.push({ t: "link", href, c: parseInline(lm[1]) });
      else text(lm[1]);
    }
    rest = rest.slice(m.index + tok.length);
  }
  return out;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const BULLET = /^(\s*)[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/;
const NUMBERED = /^(\s*)\d+[.)]\s+(?:\[( |x|X)\]\s+)?(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const FENCE = /^\s{0,3}(```|~~~)/;

export function parseMarkdown(md: string): Block[] {
  const lines = (md ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { type: "ul" | "ol"; items: { text: string; checked: boolean | null }[] } | null = null;
  let quote: string[] = [];

  const flushPara = () => {
    if (para.length) blocks.push({ type: "p", inline: parseInline(para.join(" ")) });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push({ type: list.type, items: list.items.map((i) => ({ inline: parseInline(i.text), checked: i.checked })) });
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) blocks.push({ type: "quote", inline: parseInline(quote.join(" ")) });
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      flushAll();
      const fence = line.trim().slice(0, 3);
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) body.push(lines[i++]);
      blocks.push({ type: "code", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    const h = line.match(HEADING);
    if (h) {
      flushAll();
      blocks.push({ type: "h", level: h[1].length, inline: parseInline(h[2]) });
      continue;
    }
    if (RULE.test(line)) {
      flushAll();
      blocks.push({ type: "hr" });
      continue;
    }
    const q = line.match(QUOTE);
    if (q) {
      flushPara();
      flushList();
      quote.push(q[1]);
      continue;
    }
    const b = line.match(BULLET);
    const n = b ? null : line.match(NUMBERED);
    const li = b ?? n;
    if (li) {
      flushPara();
      flushQuote();
      const type = b ? "ul" : "ol";
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push({ text: li[3], checked: li[2] === undefined ? null : li[2].toLowerCase() === "x" });
      continue;
    }
    // An indented line right after a list item continues that item.
    if (list && /^\s+/.test(line) && !para.length) {
      const items = (list as { items: { text: string }[] }).items;
      items[items.length - 1].text += ` ${line.trim()}`;
      continue;
    }
    flushList();
    flushQuote();
    para.push(line.trim());
  }
  flushAll();
  return blocks;
}

// ------------------------------------------------------------------ plain text and HTML

export function inlineText(inline: Inline[]): string {
  return inline.map((x) => (x.t === "text" || x.t === "code" ? x.v : inlineText(x.c))).join("");
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function inlineHtml(inline: Inline[]): string {
  return inline
    .map((x) => {
      switch (x.t) {
        case "text":
          return escapeHtml(x.v);
        case "code":
          return `<code>${escapeHtml(x.v)}</code>`;
        case "b":
          return `<strong>${inlineHtml(x.c)}</strong>`;
        case "i":
          return `<em>${inlineHtml(x.c)}</em>`;
        case "link":
          return `<a href="${escapeHtml(x.href)}">${inlineHtml(x.c)}</a>`;
      }
    })
    .join("");
}

/** Markdown to escaped HTML. `headingOffset` shifts heading levels (a doc's "#" becomes <h3> inside a page). */
export function markdownToHtml(md: string, headingOffset = 0): string {
  return parseMarkdown(md)
    .map((b) => {
      switch (b.type) {
        case "h": {
          const l = Math.min(6, b.level + headingOffset);
          return `<h${l}>${inlineHtml(b.inline)}</h${l}>`;
        }
        case "p":
          return `<p>${inlineHtml(b.inline)}</p>`;
        case "quote":
          return `<blockquote>${inlineHtml(b.inline)}</blockquote>`;
        case "code":
          return `<pre><code>${escapeHtml(b.text)}</code></pre>`;
        case "hr":
          return "<hr>";
        case "ul":
        case "ol":
          return `<${b.type}>${b.items
            .map((i) => `<li>${i.checked === null ? "" : `<input type="checkbox" disabled${i.checked ? " checked" : ""}> `}${inlineHtml(i.inline)}</li>`)
            .join("")}</${b.type}>`;
      }
    })
    .join("\n");
}

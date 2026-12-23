/**
 * Split an answer into sentences and classify each one:
 * - "fact":  carries one or more [n] citations (retrieved from a source)
 * - "take":  the model's own interpretation, introduced by "My take:" (continues until the next cited sentence)
 * - "plain": anything else (connective text, greetings)
 */
export type SentenceKind = "fact" | "take" | "plain";
export type AnswerPart = { type: "text"; text: string } | { type: "cite"; index: number };

export interface AnswerSentence {
  kind: SentenceKind;
  parts: AnswerPart[];
  citations: number[];
}

export type AnswerParagraph = AnswerSentence[];

const CITE = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
const TAKE = /^\s*(?:\*\*)?my take:?(?:\*\*)?:?\s*/i;
// Split after . ! ? (optionally followed by citation markers or a closing quote) and whitespace.
const SPLIT = /(?<=[.!?]["')\]]?(?:\s*\[\d+(?:\s*,\s*\d+)*\])*)\s+(?=\S)/;

export function splitSentences(paragraph: string): string[] {
  return paragraph
    .split(SPLIT)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseSentence(raw: string): { parts: AnswerPart[]; citations: number[]; take: boolean } {
  let text = raw;
  const take = TAKE.test(text);
  if (take) {
    text = text.replace(TAKE, "");
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }
  const parts: AnswerPart[] = [];
  const citations: number[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE)) {
    const at = m.index ?? 0;
    const before = text.slice(last, at);
    if (before) parts.push({ type: "text", text: before });
    for (const n of m[1].split(",")) {
      const index = Number(n.trim());
      parts.push({ type: "cite", index });
      if (!citations.includes(index)) citations.push(index);
    }
    last = at + m[0].length;
  }
  const rest = text.slice(last);
  if (rest) parts.push({ type: "text", text: rest });
  // Move punctuation that follows a run of markers in front of it: "Paris [1]." reads as "Paris.¹".
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type !== "text" || i === 0 || parts[i - 1].type !== "cite") continue;
    const m = p.text.match(/^[.,;:!?]+/);
    if (!m) continue;
    let start = i - 1;
    while (start > 0 && parts[start - 1].type === "cite") start--;
    const before = parts[start - 1];
    if (!before || before.type !== "text") continue;
    before.text = before.text.replace(/\s+$/, "") + m[0];
    p.text = p.text.slice(m[0].length);
  }
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (p.type === "text" && !p.text) parts.splice(i, 1);
  }
  // Trim the space that usually precedes a marker ("Paris [1].") so chips sit tight against words.
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (p.type === "text" && parts[i + 1].type === "cite") p.text = p.text.replace(/\s+$/, "");
  }
  return { parts, citations, take };
}

export function parseAnswer(answer: string): AnswerParagraph[] {
  const paragraphs = answer
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs.map((p) => {
    let inTake = false;
    return splitSentences(p).map((s) => {
      const { parts, citations, take } = parseSentence(s);
      if (take) inTake = true;
      else if (citations.length) inTake = false;
      const kind: SentenceKind = citations.length && !take ? "fact" : inTake ? "take" : "plain";
      return { kind, parts, citations };
    });
  });
}

/** Citations used anywhere in the answer, in first-use order. */
export function citedIndexes(answer: string): number[] {
  const out: number[] = [];
  for (const m of answer.matchAll(CITE)) for (const n of m[1].split(",")) {
    const i = Number(n.trim());
    if (!out.includes(i)) out.push(i);
  }
  return out;
}

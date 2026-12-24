/**
 * Search across meetings (GET /api/search): group hits by meeting and link each one to the place it came
 * from on the meeting's page. Pure helpers, unit tested.
 */
import type { SearchHit } from "./types";

export interface MeetingHits {
  meeting_id: string;
  title: string;
  date: string;
  hits: SearchHit[];
}

/** Hits grouped by meeting, in the order the server ranked them (a meeting's place is its best hit). */
export function groupHits(hits: SearchHit[]): MeetingHits[] {
  const groups = new Map<string, MeetingHits>();
  for (const h of hits) {
    if (!h?.meeting_id) continue;
    let g = groups.get(h.meeting_id);
    if (!g) {
      g = { meeting_id: h.meeting_id, title: h.title || "Untitled meeting", date: h.date, hits: [] };
      groups.set(h.meeting_id, g);
    }
    g.hits.push(h);
  }
  return [...groups.values()];
}

const KIND_TAB: Record<string, string> = { transcript: "transcript", notes: "notes", action_item: "actions", doc: "docs" };
export const KIND_LABEL: Record<string, string> = { transcript: "Transcript", notes: "Notes", action_item: "Action item", doc: "Doc" };

/** `/meetings/:id?tab=…` and, for a transcript line, `&t=<seconds>` so the page opens at that moment. */
export function hitLink(h: Pick<SearchHit, "meeting_id" | "kind" | "offset_s">): string {
  const p = new URLSearchParams({ tab: KIND_TAB[h.kind] ?? "notes" });
  if (h.kind === "transcript" && typeof h.offset_s === "number" && Number.isFinite(h.offset_s)) p.set("t", String(Math.max(0, Math.floor(h.offset_s))));
  return `/meetings/${encodeURIComponent(h.meeting_id)}?${p.toString()}`;
}

/** Split a snippet into plain and matching parts for the query's words (case-insensitive, 2+ letters). */
export function highlight(snippet: string, query: string): { text: string; match: boolean }[] {
  const words = [...new Set(query.toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, "")).filter((w) => w.length >= 2))];
  if (!words.length || !snippet) return [{ text: snippet, match: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return snippet.split(re).filter((t) => t !== "").map((text) => ({ text, match: words.includes(text.toLowerCase()) }));
}

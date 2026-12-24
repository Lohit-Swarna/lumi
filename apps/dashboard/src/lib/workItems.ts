/**
 * Pure helpers for a meeting's live action items (meeting.action_items in the contract).
 * The whole list is saved with PUT /api/meetings/{id}/action-items after every change.
 */
import type { WorkItem } from "./types";

let seq = 0;
export function newItemId(): string {
  seq += 1;
  return `a${Date.now().toString(36)}${seq.toString(36)}`;
}

/** Fill in what an older or partial payload leaves out. */
export function normalizeItems(items: Partial<WorkItem>[] | undefined | null): WorkItem[] {
  if (!Array.isArray(items)) return [];
  return items.map((i) => ({
    id: String(i.id ?? newItemId()),
    text: String(i.text ?? ""),
    owner: String(i.owner ?? ""),
    due: String(i.due ?? ""),
    done: !!i.done,
    source: i.source === "you" ? "you" : "lumi",
    edited: !!i.edited,
  }));
}

export function addItem(items: WorkItem[], fields: { text: string; owner?: string; due?: string }): WorkItem[] {
  return [...items, { id: newItemId(), text: fields.text.trim(), owner: (fields.owner ?? "").trim(), due: (fields.due ?? "").trim(), done: false, source: "you", edited: false }];
}

/** Change text, owner or due date. A changed Lumi item is marked as edited, so Lumi leaves it alone. */
export function editItem(items: WorkItem[], id: string, patch: Partial<Pick<WorkItem, "text" | "owner" | "due">>): WorkItem[] {
  return items.map((i) => {
    if (i.id !== id) return i;
    const next = { ...i, ...patch };
    const changed = next.text !== i.text || next.owner !== i.owner || next.due !== i.due;
    return changed ? { ...next, edited: i.source === "lumi" ? true : i.edited } : i;
  });
}

export function toggleItem(items: WorkItem[], id: string): WorkItem[] {
  return items.map((i) => (i.id === id ? { ...i, done: !i.done } : i));
}

export function removeItem(items: WorkItem[], id: string): WorkItem[] {
  return items.filter((i) => i.id !== id);
}

/** "Send the shortlist (Priya, Friday)" */
export function itemLine(i: WorkItem): string {
  const extra = [i.owner, i.due].filter(Boolean).join(", ");
  return extra ? `${i.text} (${extra})` : i.text;
}

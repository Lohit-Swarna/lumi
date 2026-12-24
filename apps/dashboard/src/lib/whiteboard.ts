/**
 * Pure helpers for whiteboard artifacts. Coordinates are in the contract's 1200 × 800 board space; the
 * board is drawn scaled to fit. When the board has groups, it is split into equal columns, one per group,
 * and a note belongs to the column its centre sits in.
 */
import type { BoardContent, BoardNote } from "./types";

export const BOARD_W = 1200;
export const BOARD_H = 800;
export const NOTE_W = 170;
export const NOTE_H = 110;
/** Space reserved at the top of each column for its label. */
export const LABEL_H = 44;
export const GAP = 14;

export const NOTE_COLORS = [
  { id: "yellow", label: "Yellow", token: "--mm-amber" },
  { id: "green", label: "Green", token: "--mm-green" },
  { id: "blue", label: "Blue", token: "--mm-blue" },
  { id: "violet", label: "Violet", token: "--mm-violet" },
  { id: "red", label: "Red", token: "--mm-red" },
] as const;
export type NoteColor = (typeof NOTE_COLORS)[number]["id"];

/** The token for a note colour; unknown names (e.g. "pink" from a newer server) fall back sensibly. */
export function colorToken(color: string): string {
  const alias: Record<string, NoteColor> = { orange: "yellow", amber: "yellow", purple: "violet", pink: "red" };
  const id = (NOTE_COLORS.find((c) => c.id === color)?.id ?? alias[color] ?? "yellow") as NoteColor;
  return NOTE_COLORS.find((c) => c.id === id)!.token;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clampPosition(x: number, y: number): { x: number; y: number } {
  return { x: Math.round(clamp(x, 0, BOARD_W - NOTE_W)), y: Math.round(clamp(y, 0, BOARD_H - NOTE_H)) };
}

export function columnWidth(groups: string[]): number {
  return BOARD_W / Math.max(1, groups.length);
}

/** The group whose column holds a note at x (by the note's centre), or "" when the board has no groups. */
export function groupAt(groups: string[], x: number): string {
  if (!groups.length) return "";
  const i = clamp(Math.floor((x + NOTE_W / 2) / columnWidth(groups)), 0, groups.length - 1);
  return groups[i];
}

let seq = 0;
export function newNoteId(): string {
  seq += 1;
  return `n${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** A free spot in a group's column (or anywhere when there are no groups), scanning top to bottom. */
export function freeSpot(board: BoardContent, group: string): { x: number; y: number } {
  const gi = board.groups.indexOf(group);
  const colW = columnWidth(board.groups);
  const x0 = gi >= 0 ? gi * colW + (colW - NOTE_W) / 2 : GAP;
  const cols = gi >= 0 ? 1 : Math.max(1, Math.floor((BOARD_W - GAP) / (NOTE_W + GAP)));
  const top = board.groups.length ? LABEL_H : GAP;
  const rows = Math.max(1, Math.floor((BOARD_H - top) / (NOTE_H + GAP)));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = x0 + c * (NOTE_W + GAP);
      const y = top + r * (NOTE_H + GAP);
      const taken = board.notes.some((n) => Math.abs(n.x - x) < NOTE_W * 0.6 && Math.abs(n.y - y) < NOTE_H * 0.6);
      if (!taken) return clampPosition(x, y);
    }
  // Everything is taken: cascade from the top.
  return clampPosition(x0 + ((board.notes.length * 12) % 60), top + ((board.notes.length * 12) % 60));
}

/**
 * Fill in what a server may leave out: groups from the notes, a colour, and positions for notes without
 * valid coordinates (placed in their group's column).
 */
export function normalizeBoard(content: Partial<BoardContent> | undefined): BoardContent {
  const raw = Array.isArray(content?.notes) ? content!.notes : [];
  const groups = Array.isArray(content?.groups) ? content!.groups.filter((g) => typeof g === "string" && g.trim()) : [];
  for (const n of raw) if (n?.group && !groups.includes(n.group)) groups.push(n.group);
  const board: BoardContent = { notes: [], groups };
  for (const n of raw) {
    if (!n) continue;
    const note: BoardNote = { id: String(n.id ?? newNoteId()), text: String(n.text ?? ""), x: Number(n.x), y: Number(n.y), color: n.color || "yellow", group: n.group ?? "" };
    if (!Number.isFinite(note.x) || !Number.isFinite(note.y)) Object.assign(note, freeSpot(board, note.group));
    else Object.assign(note, clampPosition(note.x, note.y));
    board.notes.push(note);
  }
  return board;
}

/** Move a note (clamped to the board); on a grouped board it joins the column it lands in. */
export function moveNote(board: BoardContent, id: string, x: number, y: number): BoardContent {
  const p = clampPosition(x, y);
  return {
    ...board,
    notes: board.notes.map((n) => (n.id === id ? { ...n, ...p, group: board.groups.length ? groupAt(board.groups, p.x) : n.group } : n)),
  };
}

export function updateNote(board: BoardContent, id: string, patch: Partial<Omit<BoardNote, "id">>): BoardContent {
  return { ...board, notes: board.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

export function removeNote(board: BoardContent, id: string): BoardContent {
  return { ...board, notes: board.notes.filter((n) => n.id !== id) };
}

export function addNote(board: BoardContent, opts: { group?: string; text?: string; color?: string } = {}): { board: BoardContent; note: BoardNote } {
  const group = opts.group ?? board.groups[0] ?? "";
  const note: BoardNote = { id: newNoteId(), text: opts.text ?? "", color: opts.color ?? "yellow", group, ...freeSpot(board, group) };
  return { board: { ...board, notes: [...board.notes, note] }, note };
}

/** Notes grouped for lists (exports, screen readers): groups in board order, then ungrouped notes; top to bottom. */
export function notesByGroup(board: BoardContent): { group: string; notes: BoardNote[] }[] {
  const order = [...board.groups, ""];
  const out: { group: string; notes: BoardNote[] }[] = [];
  for (const g of order) {
    const notes = board.notes.filter((n) => (g ? n.group === g : !board.groups.includes(n.group))).sort((a, b) => a.y - b.y || a.x - b.x);
    if (notes.length || (g && board.groups.includes(g))) out.push({ group: g, notes });
  }
  return out.filter((x) => x.notes.length || x.group);
}

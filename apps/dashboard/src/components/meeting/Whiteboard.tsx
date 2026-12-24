import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { BoardContent, BoardNote } from "../../lib/types";
import { cn } from "../../lib/utils";
import { addNote, BOARD_H, BOARD_W, colorToken, columnWidth, LABEL_H, moveNote, NOTE_COLORS, NOTE_H, NOTE_W, removeNote, updateNote } from "../../lib/whiteboard";
import { Button } from "../ui/button";

const pctX = (v: number) => `${(v / BOARD_W) * 100}%`;
const pctY = (v: number) => `${(v / BOARD_H) * 100}%`;
const STEP = 10;
const BIG_STEP = 50;

interface Drag {
  id: string;
  pointer: number;
  startX: number;
  startY: number;
  noteX: number;
  noteY: number;
  scale: number;
  moved: boolean;
}

/**
 * Sticky-note board in the contract's 1200 × 800 space, scaled to fit its container. Groups become labelled
 * columns. Mouse: drag to move, double-click to edit. Keyboard: Tab to a note, arrow keys move it (Shift for
 * bigger steps), Enter edits, Delete removes, Escape lets go.
 */
export function Whiteboard({ board, onChange, readOnly, label }: { board: BoardContent; onChange: (b: BoardContent) => void; readOnly?: boolean; label: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const noteRefs = useRef(new Map<string, HTMLDivElement>());
  const fresh = useRef<string | null>(null);
  const editingRef = useRef<string | null>(null);
  const helpId = useId();
  const sel = board.notes.find((n) => n.id === selected) ?? null;

  // Keep focus on the selected note after the board re-renders (moves, colour changes).
  const focusNote = (id: string | null) => {
    if (id) requestAnimationFrame(() => noteRefs.current.get(id)?.focus());
  };

  useEffect(() => {
    if (selected && !board.notes.some((n) => n.id === selected)) setSelected(null);
  }, [board, selected]);

  function startEdit(n: BoardNote) {
    if (readOnly) return;
    setSelected(n.id);
    setEditing(n.id);
    editingRef.current = n.id;
    setDraft(n.text);
  }

  function commitEdit(keep = true) {
    const id = editingRef.current;
    if (!id) return;
    editingRef.current = null;
    setEditing(null);
    const text = draft.trim();
    const wasFresh = fresh.current === id;
    fresh.current = null;
    if (!keep) {
      if (wasFresh) onChange(removeNote(board, id));
      else focusNote(id);
      return;
    }
    if (text) {
      onChange(updateNote(board, id, { text }));
      focusNote(id);
    } else onChange(removeNote(board, id));
  }

  function add() {
    const { board: next, note } = addNote(board, { group: sel?.group || undefined, color: sel?.color });
    onChange(next);
    fresh.current = note.id;
    setSelected(note.id);
    setEditing(note.id);
    editingRef.current = note.id;
    setDraft("");
  }

  function remove(id: string) {
    const i = board.notes.findIndex((n) => n.id === id);
    const next = removeNote(board, id);
    onChange(next);
    const neighbour = next.notes[Math.min(i, next.notes.length - 1)];
    setSelected(neighbour?.id ?? null);
    focusNote(neighbour?.id ?? null);
  }

  function onNoteKey(e: KeyboardEvent<HTMLDivElement>, n: BoardNote) {
    if (editing === n.id || readOnly) return;
    const step = e.shiftKey ? BIG_STEP : STEP;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      setSelected(n.id);
      onChange(moveNote(board, n.id, n.x + moves[e.key][0], n.y + moves[e.key][1]));
      focusNote(n.id);
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      startEdit(n);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(n.id);
    } else if (e.key === "Escape") {
      setSelected(null);
      (e.target as HTMLElement).blur();
    }
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>, n: BoardNote) {
    if (readOnly || editing === n.id || e.button !== 0) return;
    const rect = area.current?.getBoundingClientRect();
    const scale = rect && rect.width > 0 ? BOARD_W / rect.width : 1;
    setSelected(n.id);
    setDrag({ id: n.id, pointer: e.pointerId, startX: e.clientX, startY: e.clientY, noteX: n.x, noteY: n.y, scale, moved: false });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* not supported (tests) */
    }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dx = (e.clientX - drag.startX) * drag.scale;
    const dy = (e.clientY - drag.startY) * drag.scale;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) setDrag({ ...drag, moved: true });
    setDragPos({ x: drag.noteX + dx, y: drag.noteY + dy });
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag || e.pointerId !== drag.pointer) return;
    if (drag.moved && dragPos) onChange(moveNote(board, drag.id, dragPos.x, dragPos.y));
    setDrag(null);
    setDragPos(null);
  }

  const colW = columnWidth(board.groups);

  return (
    <div className="space-y-2">
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Whiteboard tools">
          <Button size="sm" variant="outline" icon={<Plus />} onClick={add}>Add note</Button>
          <div role="radiogroup" aria-label="Note colour" className="flex items-center gap-1 rounded-sm border border-line bg-surface-2 px-1.5 py-1">
            {NOTE_COLORS.map((c) => {
              const on = !!sel && colorToken(sel.color) === c.token;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={c.label}
                  disabled={!sel}
                  onClick={() => {
                    if (!sel) return;
                    onChange(updateNote(board, sel.id, { color: c.id }));
                    focusNote(sel.id);
                  }}
                  className={cn("size-5 rounded-full border transition-transform disabled:opacity-40", on ? "scale-110 border-fg" : "border-transparent hover:scale-110")}
                  style={{ background: `color-mix(in oklab, var(${c.token}) 55%, var(--mm-surface-1))` }}
                />
              );
            })}
          </div>
          <Button size="sm" variant="ghost" icon={<Trash2 />} disabled={!sel} onClick={() => sel && remove(sel.id)}>Delete note</Button>
          <span id={helpId} className="ml-auto hidden text-[11.5px] text-faint md:inline">Drag notes, or use the arrow keys. Enter edits, Delete removes.</span>
        </div>
      )}
      <div
        ref={area}
        role="group"
        aria-label={label}
        aria-describedby={readOnly ? undefined : helpId}
        className="relative w-full select-none overflow-hidden rounded-md border border-line bg-surface-2"
        style={{ aspectRatio: `${BOARD_W} / ${BOARD_H}`, containerType: "inline-size", backgroundImage: "radial-gradient(var(--mm-border) 1px, transparent 1px)", backgroundSize: "2.5% 3.75%" }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) setSelected(null);
        }}
      >
        {board.groups.map((g, i) => (
          <div
            key={`${g}-${i}`}
            className={cn("pointer-events-none absolute top-0 h-full", i > 0 && "border-l border-dashed border-line-strong")}
            style={{ left: pctX(i * colW), width: pctX(colW) }}
          >
            <div className="truncate px-[1.2cqw] font-medium text-muted" style={{ height: pctY(LABEL_H), lineHeight: "1", paddingTop: "1.3cqw", fontSize: "max(10px, 1.15cqw)" }}>{g}</div>
          </div>
        ))}

        {board.notes.map((n) => {
          const dragging = drag?.id === n.id && dragPos;
          const x = dragging ? dragPos!.x : n.x;
          const y = dragging ? dragPos!.y : n.y;
          const token = colorToken(n.color);
          const isSel = selected === n.id;
          return (
            <div
              key={n.id}
              ref={(el) => {
                if (el) noteRefs.current.set(n.id, el);
                else noteRefs.current.delete(n.id);
              }}
              role="button"
              tabIndex={0}
              aria-pressed={isSel}
              aria-label={`Note: ${n.text || "empty"}${n.group ? `, in ${n.group}` : ""}`}
              data-note={n.id}
              onFocus={() => setSelected(n.id)}
              onKeyDown={(e) => onNoteKey(e, n)}
              onDoubleClick={() => startEdit(n)}
              onPointerDown={(e) => onPointerDown(e, n)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              className={cn(
                "absolute flex touch-none flex-col overflow-hidden rounded-[0.5cqw] border p-[0.8cqw] text-fg shadow-sm outline-none transition-shadow",
                !readOnly && "cursor-grab active:cursor-grabbing",
                isSel && "ring-2 ring-[var(--mm-ring)]",
                dragging && "z-20 shadow-elevated",
                "focus-visible:ring-2 focus-visible:ring-violet",
              )}
              style={{
                left: pctX(x),
                top: pctY(y),
                width: pctX(NOTE_W),
                height: pctY(NOTE_H),
                fontSize: "max(10px, 1.05cqw)",
                lineHeight: 1.3,
                background: `color-mix(in oklab, var(${token}) 20%, var(--mm-surface-1))`,
                borderColor: `color-mix(in oklab, var(${token}) 45%, transparent)`,
              }}
            >
              {editing === n.id ? (
                <textarea
                  aria-label="Note text"
                  className="h-full w-full resize-none bg-transparent leading-snug text-fg outline-none"
                  value={draft}
                  autoFocus
                  onChange={(e) => setDraft(e.target.value)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      commitEdit(true);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      commitEdit(false);
                    }
                  }}
                  onBlur={() => commitEdit(true)}
                />
              ) : (
                <span className="line-clamp-5 whitespace-pre-wrap break-words">{n.text || <span className="text-faint">Empty note</span>}</span>
              )}
            </div>
          );
        })}

        {board.notes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[12.5px] text-muted">{readOnly ? "No notes on this board." : "No notes yet. Add one to start."}</div>
        )}
      </div>
    </div>
  );
}

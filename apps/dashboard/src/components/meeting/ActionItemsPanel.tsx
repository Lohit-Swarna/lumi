import { Check, ListChecks, Pencil, Plus, Sparkles, Trash2, UserRound } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { api, isUnsupported } from "../../lib/api";
import type { WorkItem } from "../../lib/types";
import { cn } from "../../lib/utils";
import { addItem, editItem, removeItem, toggleItem } from "../../lib/workItems";
import { Avatar, speakerColor } from "../meeting-bits";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { EmptyState } from "../ui/empty-state";
import { Input } from "../ui/input";
import { toast } from "../ui/toast";

function Origin({ item }: { item: WorkItem }) {
  const lumi = item.source === "lumi";
  return (
    <span
      className={cn("inline-flex items-center gap-1 text-[11px]", lumi ? "text-violet/80" : "text-faint")}
      title={lumi ? (item.edited ? "Added by Lumi, changed by you" : "Added by Lumi") : "Added by you"}
    >
      {lumi ? <Sparkles className="size-2.5" aria-hidden /> : <UserRound className="size-2.5" aria-hidden />}
      <span className="sr-only">Added by </span>
      {lumi ? (item.edited ? "Lumi · edited" : "Lumi") : "You"}
    </span>
  );
}

function ItemEditor({ item, onSave, onCancel }: { item: WorkItem; onSave: (p: Pick<WorkItem, "text" | "owner" | "due">) => void; onCancel: () => void }) {
  const [text, setText] = useState(item.text);
  const [owner, setOwner] = useState(item.owner);
  const [due, setDue] = useState(item.due);
  return (
    <form
      className="grid flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_140px_120px_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSave({ text: text.trim(), owner: owner.trim(), due: due.trim() });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <Input aria-label="Task" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      <Input aria-label="Owner" placeholder="Owner" value={owner} onChange={(e) => setOwner(e.target.value)} />
      <Input aria-label="Due" placeholder="Due" value={due} onChange={(e) => setDue(e.target.value)} />
      <span className="flex gap-1">
        <Button type="submit" size="sm" variant="primary" disabled={!text.trim()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </span>
    </form>
  );
}

/**
 * The meeting's live action items as a checklist. Every change saves the whole list
 * (PUT /api/meetings/{id}/action-items); on failure the list goes back to how it was.
 */
export function ActionItemsPanel({ meetingId, items, live, botName, onChange }: {
  meetingId: string;
  items: WorkItem[];
  live: boolean;
  botName: string;
  onChange: (items: WorkItem[]) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);
  const addRef = useRef<HTMLInputElement>(null);

  async function commit(next: WorkItem[], prev: WorkItem[], done?: string) {
    onChange(next);
    setSaving(true);
    try {
      const r = await api.saveActionItems(meetingId, next);
      if (Array.isArray(r?.items)) onChange(r.items);
      if (done) toast.success(done);
    } catch (e) {
      onChange(prev);
      toast.error(isUnsupported(e) ? "This server can't save action items yet" : "Couldn't save the action items", e);
    } finally {
      setSaving(false);
    }
  }

  function add(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    void commit(addItem(items, { text, owner, due }), items);
    setText("");
    setOwner("");
    setDue("");
    addRef.current?.focus();
  }

  const open = items.filter((i) => !i.done).length;

  return (
    <Card>
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <ListChecks className="size-3.5 text-muted" aria-hidden />
        <h2 className="text-[13px] font-medium">Action items</h2>
        <span className="text-[12px] tabular-nums text-muted">{items.length ? `${open} open of ${items.length}` : ""}</span>
        {saving && <span className="ml-auto text-[11.5px] text-faint" role="status">Saving…</span>}
      </div>
      {items.length === 0 ? (
        <EmptyState compact icon={<ListChecks />} title="No action items yet">
          {live ? `${botName} adds them as people agree on next steps. You can add your own below.` : "Add the next steps from this meeting below."}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line" aria-label="Action items">
          {items.map((i) => (
            <li key={i.id} className="group flex items-start gap-3 px-4 py-2.5">
              {editing === i.id ? (
                <ItemEditor
                  item={i}
                  onCancel={() => setEditing(null)}
                  onSave={(p) => {
                    setEditing(null);
                    void commit(editItem(items, i.id, p), items);
                  }}
                />
              ) : (
                <>
                  <input
                    type="checkbox"
                    id={`ai-${i.id}`}
                    checked={i.done}
                    onChange={() => void commit(toggleItem(items, i.id), items)}
                    className="mt-[3px] size-4 shrink-0 cursor-pointer accent-[var(--mm-violet-strong)]"
                  />
                  <div className="min-w-0 flex-1">
                    <label htmlFor={`ai-${i.id}`} className={cn("block cursor-pointer text-[13.5px] leading-snug", i.done && "text-muted line-through")}>{i.text}</label>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                      {i.owner ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 py-0.5 pl-0.5 pr-2" data-owner={i.owner}>
                          <Avatar name={i.owner} className="size-5 text-[9px]" />
                          <span className="font-medium" style={{ color: speakerColor(i.owner) }}>{i.owner}</span>
                        </span>
                      ) : (
                        <span className="text-faint">No owner yet</span>
                      )}
                      {i.due && <span>Due {i.due}</span>}
                      <Origin item={i} />
                    </div>
                  </div>
                  <span className="flex shrink-0 gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit “${i.text}”`} onClick={() => setEditing(i.id)}><Pencil /></Button>
                    <Button size="icon-sm" variant="danger-ghost" aria-label={`Delete “${i.text}”`} onClick={() => void commit(removeItem(items, i.id), items, "Action item deleted")}><Trash2 /></Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="grid gap-2 border-t border-line p-3 sm:grid-cols-[minmax(0,1fr)_140px_120px_auto]">
        <Input ref={addRef} aria-label="New action item" placeholder="Add an action item" value={text} onChange={(e) => setText(e.target.value)} />
        <Input aria-label="Owner of the new item" placeholder="Owner" value={owner} onChange={(e) => setOwner(e.target.value)} />
        <Input aria-label="Due date of the new item" placeholder="Due" value={due} onChange={(e) => setDue(e.target.value)} />
        <Button type="submit" variant="outline" icon={<Plus />} disabled={!text.trim()}>Add</Button>
      </form>
      {items.some((i) => i.done) && (
        <p className="flex items-center gap-1.5 border-t border-line px-4 py-2 text-[11.5px] text-faint"><Check className="size-3" aria-hidden />{botName} keeps what you tick, edit or add; it only updates its own untouched items.</p>
      )}
    </Card>
  );
}

import { FileText, Gavel, Lock, NotebookPen, Pencil, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, isUnsupported } from "../../lib/api";
import type { Summary } from "../../lib/types";
import { Markdown } from "../Markdown";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { EmptyState } from "../ui/empty-state";
import { Textarea } from "../ui/input";
import { toast } from "../ui/toast";

/**
 * The meeting's running notes: rendered markdown, editable. Once a person saves an edit, Lumi stops rewriting
 * the notes (notes_locked) until someone presses "Let Lumi keep updating".
 */
export function NotesPanel({ meetingId, notes, locked, live, botName, summary, showOverview = true, onChange }: {
  meetingId: string;
  notes: string;
  locked: boolean;
  live: boolean;
  botName: string;
  summary?: Summary | null;
  /** false when the page already shows the summary at the top */
  showOverview?: boolean;
  onChange: (notes: string, locked: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [startedFrom, setStartedFrom] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "unlock">("");

  function edit() {
    setDraft(notes);
    setStartedFrom(notes);
    setEditing(true);
  }

  async function save() {
    setBusy("save");
    try {
      const m = await api.saveNotes(meetingId, draft);
      onChange(typeof m?.notes === "string" ? m.notes : draft, m?.notes_locked ?? true);
      setEditing(false);
      toast.success("Notes saved", `${botName} won't change them from now on.`);
    } catch (e) {
      toast.error(isUnsupported(e) ? "This server can't save notes yet" : "Couldn't save the notes", e);
    } finally {
      setBusy("");
    }
  }

  async function unlock() {
    setBusy("unlock");
    try {
      const m = await api.unlockNotes(meetingId);
      onChange(typeof m?.notes === "string" ? m.notes : notes, m?.notes_locked ?? false);
      toast.success(`${botName} will keep the notes up to date`);
    } catch (e) {
      toast.error("Couldn't hand the notes back", e);
    } finally {
      setBusy("");
    }
  }

  const changedMeanwhile = editing && notes !== startedFrom;

  return (
    <div className="space-y-4">
      {summary && showOverview && (
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[12px] text-muted"><FileText className="size-3.5" aria-hidden />Summary</div>
          <p className="mt-1.5 text-[13.5px] leading-relaxed">{summary.overview}</p>
          <Link to={`/summaries/${meetingId}`} className="mt-3 inline-flex text-[12.5px] font-medium text-violet hover:underline">Open full minutes</Link>
        </Card>
      )}
      {!!summary?.decisions?.length && (
        <Card className="p-4">
          <h2 className="flex items-center gap-2 text-[13px] font-medium"><Gavel className="size-3.5 text-muted" aria-hidden />Decisions</h2>
          <ul className="mt-2 space-y-1.5" aria-label="Decisions">
            {summary.decisions.map((d, i) => (
              <li key={i} className="flex gap-2.5 text-[13.5px] leading-relaxed">
                <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-ok" aria-hidden />
                <span>{d}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!live && !notes.trim() && !editing ? (
        <Card className="flex flex-wrap items-center gap-3 px-4 py-3">
          <NotebookPen className="size-3.5 text-muted" aria-hidden />
          <span className="min-w-0 flex-1 text-[13px] text-muted">No running notes were kept in this meeting.</span>
          <Button size="sm" variant="outline" icon={<Pencil />} onClick={edit}>Write notes</Button>
        </Card>
      ) : (
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <NotebookPen className="size-3.5 text-muted" aria-hidden />
          <h2 className="text-[13px] font-medium">Notes</h2>
          {locked && !editing && <span className="inline-flex items-center gap-1 text-[11.5px] text-muted"><Lock className="size-3" aria-hidden />Edited by you</span>}
          <span className="ml-auto flex gap-2">
            {editing ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={busy === "save"}>Cancel</Button>
                <Button size="sm" variant="primary" loading={busy === "save"} onClick={save}>Save notes</Button>
              </>
            ) : (
              <Button size="sm" variant="outline" icon={<Pencil />} onClick={edit}>Edit</Button>
            )}
          </span>
        </div>

        {locked && !editing && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface-2/60 px-4 py-2.5 text-[12.5px]" role="status">
            <span className="min-w-0 flex-1 text-muted">You edited these notes, so {botName} won't overwrite them.</span>
            <Button size="sm" variant="outline" icon={<RotateCcw />} loading={busy === "unlock"} onClick={unlock}>Let {botName} keep updating</Button>
          </div>
        )}

        <div className="p-4">
          {editing ? (
            <div className="space-y-2">
              {changedMeanwhile && (
                <p className="rounded-sm bg-[color-mix(in_oklab,var(--mm-amber)_10%,transparent)] px-3 py-2 text-[12px] text-warn" role="status">
                  {botName} updated the notes while you were editing. Saving keeps your version.
                </p>
              )}
              <Textarea
                aria-label="Notes"
                className="min-h-[320px] resize-y font-mono text-[12.5px]"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void save();
                  if (e.key === "Escape") setEditing(false);
                }}
                autoFocus
              />
              <p className="text-[11.5px] text-faint"># for headings, - for lists, **bold**. Press Ctrl+Enter to save.</p>
            </div>
          ) : (
            <Markdown
              text={notes}
              empty={
                <EmptyState compact icon={<NotebookPen />} title="No notes yet" action={<Button size="sm" variant="outline" icon={<Pencil />} onClick={edit}>Write notes</Button>}>
                  {live ? `${botName} keeps short running notes as the meeting goes on.` : "Nothing was noted in this meeting."}
                </EmptyState>
              }
            />
          )}
        </div>
      </Card>
      )}
    </div>
  );
}

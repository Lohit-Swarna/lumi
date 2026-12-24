import { AlertTriangle, Eye, Loader2, PencilLine, Save, Sparkles, Trash2, Wand2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, isConflict } from "../../lib/api";
import { relative } from "../../lib/format";
import type { Artifact, BoardContent } from "../../lib/types";
import { normalizeBoard, notesByGroup } from "../../lib/whiteboard";
import { ConfirmDialog } from "../ConfirmDialog";
import { Markdown } from "../Markdown";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Input, Textarea } from "../ui/input";
import { Segmented } from "../ui/segmented";
import { toast } from "../ui/toast";
import { Whiteboard } from "./Whiteboard";

type Body = { markdown: string } | BoardContent;

function bodyOf(a: Artifact): Body {
  return a.kind === "whiteboard" ? normalizeBoard(a.content) : { markdown: a.content?.markdown ?? "" };
}
const same = (a: Body, b: Body) => JSON.stringify(a) === JSON.stringify(b);

/** Find the newer copy in a 409 answer (`detail.current`), or fetch it. */
async function currentFrom(e: unknown, id: string): Promise<Artifact> {
  const d = (e as { detail?: unknown }).detail;
  const cur = d && typeof d === "object" && "current" in d ? (d as { current: Artifact }).current : null;
  return cur?.id ? cur : api.artifact(id);
}

function BoardSummary({ board }: { board: BoardContent }) {
  const groups = notesByGroup(board);
  if (!groups.length) return <p className="text-[12.5px] text-muted">No notes.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {groups.map((g) => (
        <div key={g.group || "_"}>
          <div className="text-[12px] font-medium text-muted">{g.group || "Other notes"}</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px]">{g.notes.map((n) => <li key={n.id}>{n.text}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Editor for one doc or whiteboard. Docs are saved with a Save button; whiteboards save by themselves a moment
 * after each change. Every save sends the version it started from; when someone (or Lumi) saved a newer one
 * the server answers 409 and the user chooses to keep theirs or take the newer one.
 */
export function ArtifactEditor({ artifact, botName, onSaved, onRemoved, saveDelay = 800 }: {
  artifact: Artifact;
  botName: string;
  onSaved: (a: Artifact) => void;
  onRemoved: (id: string) => void;
  /** Whiteboards only: wait this long after the last change before saving. */
  saveDelay?: number;
}) {
  const board = artifact.kind === "whiteboard";
  const [title, setTitle] = useState(artifact.title);
  const [body, setBody] = useState<Body>(() => bodyOf(artifact));
  const [base, setBase] = useState(artifact.version);
  const [saved, setSaved] = useState<{ title: string; body: Body }>(() => ({ title: artifact.title, body: bodyOf(artifact) }));
  // A doc with text opens as a preview; an empty one opens ready to write.
  const [mode, setMode] = useState<"write" | "preview">(() => (artifact.content?.markdown?.trim() ? "preview" : "write"));
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<Artifact | null>(null);
  const [revise, setRevise] = useState("");
  const [revising, setRevising] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const inFlight = useRef(false);

  const dirty = title !== saved.title || !same(body, saved.body);
  const drafting = artifact.status === "drafting";
  const newer = artifact.version > base;

  // Take in updates from the server (Lumi drafting or revising, another tab) when nothing local is unsaved.
  const lastId = useRef(artifact.id);
  const lastStatus = useRef(artifact.status);
  useEffect(() => {
    const switched = lastId.current !== artifact.id;
    const justDrafted = lastStatus.current === "drafting" && artifact.status === "ready";
    lastId.current = artifact.id;
    lastStatus.current = artifact.status;
    if (!switched && dirty && !drafting) return;
    if (!switched && artifact.version < base) return;
    const b = bodyOf(artifact);
    setTitle(artifact.title);
    setBody(b);
    setBase(artifact.version);
    setSaved({ title: artifact.title, body: b });
    if (switched || justDrafted) {
      setConflict(null);
      setMode("markdown" in b && b.markdown.trim() ? "preview" : "write");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact.id, artifact.version, artifact.status, artifact.updated_at]);

  const save = useCallback(
    async (opts: { version?: number; quiet?: boolean } = {}) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setSaving(true);
      const sent = { title, body };
      try {
        const r = await api.updateArtifact(artifact.id, { title: title.trim() || artifact.title, content: body, version: opts.version ?? base });
        const next: Artifact = r?.id ? r : { ...artifact, title: sent.title, content: sent.body, version: (opts.version ?? base) + 1 };
        setBase(next.version);
        setSaved(sent);
        setConflict(null);
        onSaved(next);
        if (!opts.quiet) toast.success(board ? "Whiteboard saved" : "Doc saved", `Version ${next.version}`);
      } catch (e) {
        if (isConflict(e)) {
          try {
            setConflict(await currentFrom(e, artifact.id));
          } catch (e2) {
            toast.error("Couldn't load the newer version", e2);
          }
        } else toast.error(board ? "Couldn't save the whiteboard" : "Couldn't save the doc", e);
      } finally {
        inFlight.current = false;
        setSaving(false);
      }
    },
    [artifact, base, body, board, onSaved, title],
  );

  // Whiteboards save by themselves shortly after a change. The timer only restarts when the content changes,
  // not when a live event re-renders the page (which would keep pushing the save back during a call).
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    if (!board || !dirty || conflict || drafting || saving) return;
    const t = window.setTimeout(() => void saveRef.current({ quiet: true }), saveDelay);
    return () => window.clearTimeout(t);
  }, [board, dirty, conflict, drafting, saveDelay, body, title, saving]);

  function takeNewer(cur: Artifact) {
    const b = bodyOf(cur);
    setTitle(cur.title);
    setBody(b);
    setBase(cur.version);
    setSaved({ title: cur.title, body: b });
    setConflict(null);
    onSaved(cur);
  }

  async function askRevise() {
    if (!revise.trim()) return;
    setRevising(true);
    try {
      const r = await api.reviseArtifact(artifact.id, revise.trim());
      onSaved(r?.id ? r : { ...artifact, status: "drafting", request: revise.trim() });
      setRevise("");
      toast.info(`${botName} is revising “${artifact.title}”`, "It updates here when it's done.");
    } catch (e) {
      toast.error("Couldn't ask for a revision", e);
    } finally {
      setRevising(false);
    }
  }

  const conflictBody = useMemo(() => (conflict ? bodyOf(conflict) : null), [conflict]);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <Input
          aria-label="Title"
          value={title}
          disabled={drafting}
          onChange={(e) => setTitle(e.target.value)}
          className="h-8 min-w-0 flex-1 border-transparent bg-transparent px-1 text-[14px] font-medium hover:border-line"
        />
        <span className="text-[11.5px] tabular-nums text-faint" title={artifact.updated_at}>
          Version {base}{artifact.updated_at ? ` · ${relative(artifact.updated_at)}` : ""}
        </span>
        {board ? (
          <span className="w-24 text-right text-[11.5px] text-muted" role="status">{saving ? "Saving…" : dirty ? "Unsaved" : "Saved"}</span>
        ) : (
          <>
            <Segmented size="sm" aria-label="Editor view" value={mode} onChange={setMode} options={[{ value: "write", label: "Write", icon: <PencilLine /> }, { value: "preview", label: "Preview", icon: <Eye /> }]} />
            <Button size="sm" variant="primary" icon={<Save />} loading={saving} disabled={!dirty || drafting || !!conflict} onClick={() => void save()}>Save</Button>
          </>
        )}
        <Button size="icon-sm" variant="ghost" aria-label={`Delete “${artifact.title}”`} onClick={() => setDeleteOpen(true)}><Trash2 /></Button>
      </div>

      {(artifact.request || artifact.requested_by) && (
        <div className="flex items-center gap-1.5 border-b border-line px-4 py-1.5 text-[11.5px] text-muted">
          <Sparkles className="size-3 text-violet" aria-hidden />
          <span className="truncate">{artifact.requested_by ? `${artifact.requested_by} asked: ` : "Asked: "}“{artifact.request}”</span>
        </div>
      )}

      {drafting && (
        <div className="flex items-center gap-2 border-b border-line bg-violet-soft px-4 py-2 text-[12.5px]" role="status">
          <Loader2 className="size-3.5 animate-spin text-violet" aria-hidden />
          <span className="font-medium text-fg">{botName} is {artifact.version > 1 ? "revising" : "drafting"} this {board ? "whiteboard" : "doc"}…</span>
          <span className="text-muted">It shows up here when it's ready.</span>
        </div>
      )}
      {artifact.status === "failed" && (
        <div className="flex flex-wrap items-center gap-2 border-b border-bad/30 bg-[color-mix(in_oklab,var(--mm-red)_7%,transparent)] px-4 py-2 text-[12.5px]" role="alert">
          <AlertTriangle className="size-3.5 text-bad" aria-hidden />
          <span className="min-w-0 flex-1 text-fg">{botName} couldn't finish this. {artifact.error}</span>
          {artifact.request && <Button size="sm" variant="outline" onClick={() => { setRevise(artifact.request); }}>Try again</Button>}
        </div>
      )}
      {newer && dirty && !conflict && (
        <div className="border-b border-line bg-[color-mix(in_oklab,var(--mm-amber)_8%,transparent)] px-4 py-2 text-[12px] text-warn" role="status">
          There's a newer version (version {artifact.version}). When you save, you can choose which one to keep.
        </div>
      )}

      {conflict && conflictBody && (
        <div className="space-y-3 border-b border-line bg-surface-2/70 px-4 py-3" role="alert" aria-label="Newer version">
          <div className="flex items-start gap-2 text-[12.5px]">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
            <div>
              <div className="font-medium text-fg">This {board ? "whiteboard" : "doc"} changed while you were editing</div>
              <div className="text-muted">Version {conflict.version} was saved{conflict.updated_at ? ` ${relative(conflict.updated_at)}` : ""}. Here it is:</div>
            </div>
          </div>
          <div className="scroll-thin max-h-56 overflow-y-auto rounded-sm border border-line bg-surface-1 p-3">
            <div className="mb-1.5 text-[13px] font-medium">{conflict.title}</div>
            {"markdown" in conflictBody ? <Markdown text={conflictBody.markdown} className="text-[12.5px]" /> : <BoardSummary board={conflictBody} />}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" loading={saving} onClick={() => void save({ version: conflict.version })}>Keep mine</Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => takeNewer(conflict)}>Use the newer version</Button>
          </div>
        </div>
      )}

      <div className="p-4">
        {"markdown" in body ? (
          mode === "write" && !drafting ? (
            <Textarea
              aria-label="Doc text"
              className="min-h-[380px] resize-y font-mono text-[12.5px]"
              value={body.markdown}
              onChange={(e) => setBody({ markdown: e.target.value })}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                  e.preventDefault();
                  if (dirty && !conflict) void save();
                }
              }}
            />
          ) : (
            <div className="min-h-[200px]" aria-busy={drafting || undefined} onDoubleClick={() => !drafting && setMode("write")}>
              <Markdown text={body.markdown} empty={<p className="text-[12.5px] text-muted">{drafting ? "" : "This doc is empty."}</p>} />
            </div>
          )
        ) : (
          <Whiteboard board={body} onChange={(b) => setBody(b)} readOnly={drafting} label={`Whiteboard: ${title || "Untitled"}`} />
        )}
      </div>

      <form
        className="flex flex-wrap items-start gap-2 border-t border-line bg-surface-2/40 px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          void askRevise();
        }}
      >
        <Wand2 className="mt-2 size-4 shrink-0 text-violet" aria-hidden />
        <Textarea
          aria-label={`Ask ${botName} to revise`}
          placeholder={board ? "e.g. Add the costs we mentioned to each option" : "e.g. Add a timeline and who owns each step"}
          className="min-h-8 flex-1 py-1.5"
          rows={1}
          value={revise}
          disabled={drafting}
          onChange={(e) => setRevise(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).form?.requestSubmit();
            }
          }}
        />
        <Button type="submit" variant="outline" loading={revising} disabled={!revise.trim() || drafting || dirty}>Ask {botName} to revise</Button>
        {dirty && !drafting && <p className="w-full pl-6 text-[11.5px] text-faint">Save your changes first, so {botName} works from them.</p>}
      </form>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        danger
        title={`Delete “${artifact.title}”?`}
        description={`This ${board ? "whiteboard" : "doc"} is removed from the meeting's page. This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          try {
            await api.deleteArtifact(artifact.id);
            onRemoved(artifact.id);
            toast.success(board ? "Whiteboard deleted" : "Doc deleted");
          } catch (e) {
            toast.error("Couldn't delete it", e);
            throw e;
          }
        }}
      />
    </Card>
  );
}

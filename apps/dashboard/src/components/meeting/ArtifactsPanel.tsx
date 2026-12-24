import { FileText, Loader2, Plus, StickyNote } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, isUnsupported } from "../../lib/api";
import { relative } from "../../lib/format";
import type { Artifact, ArtifactKind } from "../../lib/types";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Dialog, DialogContent } from "../ui/dialog";
import { EmptyState } from "../ui/empty-state";
import { Field, Input, Textarea } from "../ui/input";
import { toast } from "../ui/toast";
import { ArtifactEditor } from "./ArtifactEditor";

const COPY: Record<ArtifactKind, { one: string; many: string; button: string; placeholder: string; inCall: string; icon: typeof FileText }> = {
  doc: {
    one: "doc",
    many: "Docs",
    button: "New doc",
    placeholder: "A plan for the offsite: options, costs, and who does what",
    inCall: "“Lumi, draft a plan for …” or /doc in the chat",
    icon: FileText,
  },
  whiteboard: {
    one: "whiteboard",
    many: "Whiteboards",
    button: "New whiteboard",
    placeholder: "The venue options we discussed, grouped by pros and cons",
    inCall: "“Lumi, put … on a whiteboard” or /board in the chat",
    icon: StickyNote,
  },
};

/** Asks what Lumi should draft, then creates the doc or whiteboard (POST /api/meetings/{id}/artifacts). */
export function NewArtifactDialog({ meetingId, kind, open, onOpenChange, botName, onCreated }: {
  meetingId: string;
  kind: ArtifactKind;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  botName: string;
  onCreated: (a: Artifact | null) => void;
}) {
  const [request, setRequest] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const c = COPY[kind];
  useEffect(() => {
    if (open) {
      setRequest("");
      setTitle("");
    }
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!request.trim()) return;
    setBusy(true);
    try {
      const a = await api.createArtifact(meetingId, { kind, request: request.trim(), ...(title.trim() ? { title: title.trim() } : {}) });
      onCreated(a?.id ? a : null);
      onOpenChange(false);
      toast.info(`${botName} is drafting your ${c.one}`, "It appears here in a moment.");
    } catch (err) {
      toast.error(isUnsupported(err) ? `This server can't make ${c.many.toLowerCase()} yet` : `Couldn't start the ${c.one}`, err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={c.button} description={`${botName} drafts it from what has been said in this meeting. You can edit it afterwards.`} className="max-w-lg">
        <form onSubmit={submit} className="space-y-4 pb-3">
          <Field label={`What should ${botName} draft?`}>
            {(id) => (
              <Textarea
                id={id}
                autoFocus
                placeholder={c.placeholder}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    (e.target as HTMLTextAreaElement).form?.requestSubmit();
                  }
                }}
              />
            )}
          </Field>
          <Field label="Title" hint={`Optional. ${botName} picks one if you leave it empty.`}>
            {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!request.trim()}>Start drafting</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The Docs or Whiteboard tab: a picker for this meeting's artifacts of one kind, and the editor for the chosen one. */
export function ArtifactsPanel({ kind, meetingId, artifacts, botName, unsupported, onUpsert, onRemove, onReload, saveDelay }: {
  kind: ArtifactKind;
  meetingId: string;
  /** All artifacts of the meeting, newest first (null while loading). */
  artifacts: Artifact[] | null;
  botName: string;
  unsupported?: boolean;
  onUpsert: (a: Artifact) => void;
  onRemove: (id: string) => void;
  onReload: () => void;
  saveDelay?: number;
}) {
  const c = COPY[kind];
  const list = (artifacts ?? []).filter((a) => a.kind === kind);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const current = list.find((a) => a.id === selected) ?? list[0] ?? null;
  const Icon = c.icon;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {list.length > 0 && (
          <div className="scroll-thin flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-0.5" role="list" aria-label={c.many}>
            {list.map((a) => {
              const on = current?.id === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="listitem"
                  aria-current={on || undefined}
                  onClick={() => setSelected(a.id)}
                  className={cn(
                    "inline-flex h-8 max-w-[240px] shrink-0 items-center gap-1.5 rounded-sm border px-2.5 text-[12.5px] transition-colors",
                    on ? "border-violet/50 bg-violet-soft text-fg" : "border-line bg-surface-1 text-muted hover:border-line-strong hover:text-fg",
                  )}
                  title={a.updated_at ? `Updated ${relative(a.updated_at)}` : undefined}
                >
                  {a.status === "drafting" ? <Loader2 className="size-3.5 shrink-0 animate-spin text-violet" aria-label="Drafting" /> : <Icon className="size-3.5 shrink-0" aria-hidden />}
                  <span className="truncate">{a.title || `Untitled ${c.one}`}</span>
                  {a.status === "failed" && <span className="text-[11px] text-bad">failed</span>}
                </button>
              );
            })}
          </div>
        )}
        <Button className={list.length ? "" : "ml-auto"} variant="outline" icon={<Plus />} onClick={() => setCreating(true)} disabled={unsupported}>{c.button}</Button>
      </div>

      {artifacts === null ? (
        <Card className="flex items-center justify-center gap-2 p-10 text-[12.5px] text-muted" aria-busy="true"><Loader2 className="size-4 animate-spin" aria-hidden />Loading…</Card>
      ) : !current ? (
        <Card>
          <EmptyState
            icon={<Icon />}
            title={unsupported ? `${c.many} need a newer Lumi server` : `No ${c.many.toLowerCase()} yet`}
            action={unsupported ? undefined : <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>{c.button}</Button>}
          >
            {unsupported ? "Update the server to draft docs and whiteboards with Lumi." : <>Ask in the call: {c.inCall}. Or start one here and {botName} drafts it from the conversation.</>}
          </EmptyState>
        </Card>
      ) : (
        <ArtifactEditor key={current.id} artifact={current} botName={botName} onSaved={onUpsert} onRemoved={(id) => { onRemove(id); setSelected(null); }} saveDelay={saveDelay} />
      )}

      <NewArtifactDialog
        meetingId={meetingId}
        kind={kind}
        open={creating}
        onOpenChange={setCreating}
        botName={botName}
        onCreated={(a) => {
          if (a) {
            onUpsert(a);
            setSelected(a.id);
          } else onReload();
        }}
      />
    </div>
  );
}

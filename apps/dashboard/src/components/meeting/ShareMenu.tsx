import { AlertTriangle, BriefcaseBusiness, ChevronDown, ClipboardCopy, FileText, ListTodo, MessageSquare, NotebookPen, Settings2, Share2, Webhook } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../../hooks/useApi";
import { api, isUnsupported } from "../../lib/api";
import { copyToClipboard, menuTargets, openGoogleDoc, PART_LABELS, targetInfo, type TargetInfo } from "../../lib/sharing";
import type { SharePart, SharePreview, ShareTarget } from "../../lib/types";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, MenuHint } from "../ui/dropdown-menu";
import { toast } from "../ui/toast";

const ICONS: Record<TargetInfo["kind"], ReactNode> = {
  copy: <ClipboardCopy />,
  message: <MessageSquare />,
  page: <NotebookPen />,
  tasks: <ListTodo />,
  crm: <BriefcaseBusiness />,
  webhook: <Webhook />,
};

/**
 * "Share": copy the notes, or send them to Slack, Notion or a task tool. Every choice opens a preview of
 * exactly what goes where; nothing leaves Lumi until the person presses the button under it.
 * `trigger` lets another part of the page (a Share card, for example) open the same menu.
 */
export function ShareMenu({ meetingId, trigger }: { meetingId: string; trigger?: ReactNode }) {
  const connections = useApi(() => api.shareConnections(), []);
  const [target, setTarget] = useState<ShareTarget | null>(null);
  const { ready, notSetUp } = menuTargets(connections.data);
  const unsupported = connections.error && isUnsupported(connections.error);
  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && void connections.reload()}>
        <DropdownMenuTrigger asChild>{trigger ?? <Button variant="outline" icon={<Share2 />}>Share<ChevronDown className="-mr-1 ml-0.5 opacity-60" /></Button>}</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Share the notes</DropdownMenuLabel>
          {ready.filter((t) => !unsupported || t.kind === "copy").map((t) => (
            <DropdownMenuItem key={t.id} onSelect={() => setTarget(t.id)}>
              {t.id === "google_docs" ? <FileText /> : ICONS[t.kind]}
              {t.action}
            </DropdownMenuItem>
          ))}
          {!unsupported && notSetUp.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/settings#sharing"><Settings2 />Set up more apps<MenuHint>{notSetUp.length}</MenuHint></Link>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {target && <ShareDialog meetingId={meetingId} target={target} onClose={() => setTarget(null)} />}
    </>
  );
}

export function ShareDialog({ meetingId, target, onClose }: { meetingId: string; target: ShareTarget; onClose: () => void }) {
  const info = targetInfo(target);
  const [include, setInclude] = useState<Partial<Record<SharePart, boolean>> | undefined>(undefined);
  const [itemIds, setItemIds] = useState<string[] | undefined>(undefined);
  const [preview, setPreview] = useState<SharePreview | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const my = ++seq.current;
    setError(null);
    api.sharePreview(meetingId, { target, include, item_ids: itemIds })
      .then((p) => { if (my === seq.current) setPreview(p); })
      .catch((e) => { if (my === seq.current) setError(e); });
  }, [meetingId, target, include, itemIds]);

  const isTasks = info.kind === "tasks";
  const parts = preview?.include;
  const count = preview?.tasks.length ?? 0;

  async function go() {
    if (!preview) return;
    setBusy(true);
    try {
      if (info.kind === "copy") {
        await copyToClipboard(preview.markdown, target === "google_docs" ? preview.html : undefined);
        if (target === "google_docs") {
          openGoogleDoc();
          toast.success("Copied. Paste into the new Google Doc", "The notes are on your clipboard; press Ctrl+V or ⌘V in the document.");
        } else {
          toast.success("Copied as Markdown");
        }
      } else {
        const r = await api.share(meetingId, { target, include, item_ids: itemIds, preview_id: preview.preview_id });
        toast.success(r.message, r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer" className="underline">Open it</a> : undefined);
      }
      onClose();
    } catch (e) {
      toast.error(info.kind === "copy" ? "Couldn't copy the notes" : `Couldn't share to ${info.label}`, e);
      if (info.kind !== "copy") setInclude((v) => (v ? { ...v } : v)); // look again: the preview may have changed
    } finally {
      setBusy(false);
    }
  }

  const action = info.kind === "copy"
    ? (target === "google_docs" ? "Copy and open Google Docs" : "Copy")
    : isTasks
      ? `Add ${count} task${count === 1 ? "" : "s"}`
      : `Send to ${preview?.destination || info.label}`;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-xl"
        title={info.action}
        description={info.kind === "copy"
          ? "Stays on this computer until you paste it."
          : <>Only what you see below goes to {preview?.destination || info.label}. No audio, ever.</>}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={busy || !preview || preview.empty || !preview.connected} onClick={() => void go()}>{action}</Button>
          </>
        }
      >
        {error ? (
          <p className="text-[13px] text-bad">{isUnsupported(error) ? "This version of Lumi can't share yet." : String((error as Error)?.message ?? error)}</p>
        ) : !preview ? (
          <div className="h-40 animate-pulse rounded-sm bg-surface-2" />
        ) : (
          <div className="space-y-3">
            {preview.warnings.map((w) => (
              <div key={w} className="flex items-start gap-2 rounded-sm border border-warn/30 bg-[color-mix(in_oklab,var(--mm-amber)_6%,transparent)] px-3 py-2 text-[12px] text-muted">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" />
                <span>{w}{!preview.connected && <> <Link to="/settings#sharing" className="text-fg underline" onClick={onClose}>Open Settings</Link></>}</span>
              </div>
            ))}
            {isTasks ? (
              <fieldset>
                <legend className="mb-1.5 text-[12.5px] font-medium">Open action items</legend>
                {preview.all_items.length === 0 && <p className="text-[12.5px] text-muted">There are no open action items in this meeting.</p>}
                <ul className="space-y-1">
                  {preview.all_items.map((it) => {
                    const on = itemIds ? itemIds.includes(it.id) : true;
                    return (
                      <li key={it.id}>
                        <label className="flex cursor-pointer items-start gap-2 text-[13px]">
                          <input type="checkbox" className="mt-[3px] size-3.5 accent-[var(--mm-violet-strong)]" checked={on}
                            onChange={() => {
                              const all = preview.all_items.map((x) => x.id);
                              const cur = itemIds ?? all;
                              setItemIds(on ? cur.filter((x) => x !== it.id) : [...cur, it.id]);
                            }} />
                          <span>{it.owner && <span className="font-medium">{it.owner}: </span>}{it.title}{it.due && <span className="text-muted"> (due {it.due})</span>}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-[12px] text-muted">Each becomes one task with the meeting's name and date. Nothing else from the meeting is sent.</p>
              </fieldset>
            ) : (
              <>
                <fieldset className="flex flex-wrap gap-x-4 gap-y-1.5">
                  <legend className="sr-only">What to include</legend>
                  {parts && PART_LABELS.map(([key, label]) => (
                    <label key={key} className="flex cursor-pointer items-center gap-1.5 text-[12.5px]">
                      <input type="checkbox" className="size-3.5 accent-[var(--mm-violet-strong)]" checked={!!parts[key]}
                        onChange={(e) => setInclude({ ...parts, [key]: e.target.checked })} />
                      {label}
                    </label>
                  ))}
                </fieldset>
                {preview.payload ? (
                  <>
                    <p className="text-[12px] text-muted">Sent as JSON data, with a copy of the notes as Markdown. Parts you untick are sent empty.</p>
                    <pre aria-label="Preview" className="max-h-72 overflow-auto whitespace-pre-wrap rounded-sm border border-line bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed text-fg">{JSON.stringify({ ...preview.payload, markdown: "…" }, null, 2)}</pre>
                  </>
                ) : (
                  <pre aria-label="Preview" className="max-h-72 overflow-auto whitespace-pre-wrap rounded-sm border border-line bg-surface-2 p-3 font-sans text-[12.5px] leading-relaxed text-fg">{preview.markdown}</pre>
                )}
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

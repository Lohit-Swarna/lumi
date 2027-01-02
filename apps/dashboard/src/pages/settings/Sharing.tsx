import { CheckCircle2, ExternalLink } from "lucide-react";
import { useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Field, Input } from "../../components/ui/input";
import { toast } from "../../components/ui/toast";
import { useApi } from "../../hooks/useApi";
import { api, isUnsupported } from "../../lib/api";
import { KIND_GROUPS } from "../../lib/sharing";
import type { ShareConnection } from "../../lib/types";

/**
 * Settings > Sharing: the places meeting notes can go. Keys stay on the computer (or team server) that runs
 * Lumi; this page never gets them back, only whether they are set. Markdown and Google Docs need no setup.
 */
export function SharingSettings({ disabled }: { disabled?: boolean }) {
  const list = useApi(() => api.shareConnections(), []);
  const [open, setOpen] = useState<string | null>(null);
  if (list.error) {
    return <p className="text-[12.5px] text-muted">{isUnsupported(list.error) ? "This version of Lumi can't share to other apps yet. Copying the notes still works from each meeting's Share menu." : "Couldn't load sharing."}</p>;
  }
  return (
    <div className="space-y-3">
      <p className="text-[12.5px] leading-relaxed text-muted">
        Nothing is shared by itself: you pick a meeting, look at exactly what would go, then send it. Copying as Markdown
        and into Google Docs needs no setup. On a team server, these connections are shared by everyone who uses it.
      </p>
      {KIND_GROUPS.map((g) => {
        const items = (list.data ?? []).filter((c) => c.kind === g.kind);
        if (!items.length) return null;
        return (
          <section key={g.kind} aria-label={g.title}>
            <h4 className="mb-1.5 text-[11.5px] font-medium uppercase tracking-wide text-faint">{g.title}</h4>
            <ul className="divide-y divide-line rounded-sm border border-line">
              {items.map((c) => (
                <li key={c.id} className="px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px] font-medium">
                        {c.label}
                        {c.connected && <Badge tone="green"><CheckCircle2 className="size-3" />Connected</Badge>}
                      </div>
                      <div className="text-[12px] text-muted">{c.connected ? c.destination : g.line}</div>
                    </div>
                    <Button variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(open === c.id ? null : c.id)}>
                      {open === c.id ? "Close" : c.connected ? "Change" : "Set up"}
                    </Button>
                  </div>
                  {open === c.id && <ConnectionForm c={c} disabled={disabled} onDone={() => { setOpen(null); void list.reload(); }} />}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function ConnectionForm({ c, disabled, onDone }: { c: ShareConnection; disabled?: boolean; onDone: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...c.values }));
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  async function save() {
    setBusy("save");
    setResult(null);
    try {
      await api.connectShare(c.id, values);
      const t = await api.testShare(c.id);
      setResult(t);
      if (t.ok) {
        toast.success(`${c.label} is set up`, t.message);
        onDone();
      }
    } catch (e) {
      setResult({ ok: false, message: (e as Error)?.message ?? String(e) });
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    try {
      await api.disconnectShare(c.id);
      toast.success(`${c.label} removed`, "Its key is deleted from Lumi.");
      onDone();
    } catch (e) {
      toast.error(`Couldn't remove ${c.label}`, e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {c.fields.map((f) => (
        <Field key={f.key} label={f.label + (f.required ? "" : " (optional)")} hint={f.hint}>
          {(id) => (
            <Input id={id} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false} disabled={disabled}
              placeholder={f.secret && c.secrets_set[f.key] ? "Saved. Leave empty to keep it." : f.placeholder}
              value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
          )}
        </Field>
      ))}
      {result && <p role="status" className={result.ok ? "text-[12.5px] text-ok" : "text-[12.5px] text-bad"}>{result.message}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" size="sm" loading={busy === "save"} disabled={disabled || busy !== null}>Save and check</Button>
        {c.connected && <Button type="button" variant="danger-ghost" size="sm" loading={busy === "remove"} disabled={disabled || busy !== null} onClick={() => void remove()}>Remove</Button>}
        {c.help_url && (
          <a href={c.help_url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
            How to get these<ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </form>
  );
}

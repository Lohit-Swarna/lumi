import { AlertTriangle, Check, Download, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { useCompanion } from "../hooks/useCompanion";
import { api } from "../lib/api";
import { setupProgress } from "../lib/companion";
import { bytes } from "../lib/format";
import type { SetupComponent, SetupProfile } from "../lib/types";
import { cn } from "../lib/utils";
import { Mascot } from "./Logo";
import { Button } from "./ui/button";
import { Segmented } from "./ui/segmented";
import { toast } from "./ui/toast";

const STATUS_TEXT: Record<string, string> = {
  missing: "Not downloaded",
  queued: "Waiting",
  downloading: "Downloading",
  verifying: "Checking",
  ready: "Ready",
  error: "Failed",
};

function ComponentRow({ c }: { c: SetupComponent }) {
  const pct = c.size_bytes ? Math.round((Math.min(c.downloaded_bytes, c.size_bytes) / c.size_bytes) * 100) : 0;
  const done = c.status === "ready";
  const busy = c.status === "downloading" || c.status === "verifying" || c.status === "queued";
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-fg">
          {done ? <Check className="size-3.5 text-ok" aria-hidden /> : c.status === "error" ? <AlertTriangle className="size-3.5 text-bad" aria-hidden /> : <span className={cn("size-1.5 rounded-full", busy ? "bg-violet" : "bg-faint")} aria-hidden />}
          <span className="truncate">{c.name}</span>
        </div>
        <div className="truncate text-[11.5px] text-muted">{c.status === "error" && c.error ? c.error : c.description}</div>
      </div>
      <div className="text-right text-[11.5px] tabular-nums text-muted">
        {c.status === "downloading" ? `${bytes(c.downloaded_bytes)} / ${bytes(c.size_bytes)}` : c.status === "missing" || done ? bytes(c.size_bytes) : `${STATUS_TEXT[c.status] ?? c.status} · ${bytes(c.size_bytes)}`}
      </div>
      <div className="col-span-2 h-1 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label={`${c.name} download`} aria-valuenow={done ? 100 : pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full transition-[width] duration-300", done ? "bg-ok" : c.status === "error" ? "bg-bad" : "bg-violet")} style={{ width: `${done ? 100 : c.status === "verifying" ? 100 : pct}%` }} />
      </div>
    </li>
  );
}

/**
 * First-run setup: shown at the top of every page while GET /api/setup/status says `ready: false`.
 * Progress comes from `setup_progress` events; `setup_done` hides it. Older servers (404) never show it.
 */
export function SetupBanner() {
  const { setup } = useCompanion();
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<SetupProfile | null>(null);
  const s = setup.data;
  if (!s || s.ready) return null;
  const p = setupProgress(s);
  const chosen = profile ?? s.profile;
  const remainingBytes = p.total - p.done;

  async function install(components?: string[]) {
    setBusy(true);
    try {
      await api.setupInstall({ profile: chosen, ...(components ? { components } : {}) });
      if (profile && profile !== s?.profile) await setup.reload();
    } catch (e) {
      toast.error("Couldn't start the download", e);
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    try {
      await api.setupCancel();
    } catch (e) {
      toast.error("Couldn't stop the download", e);
    }
  }

  return (
    <section aria-label="Setup" className="border-b border-line bg-[linear-gradient(180deg,var(--mm-violet-soft),transparent)]">
      <div className="mx-auto w-full max-w-[1160px] px-4 py-5 sm:px-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div className="flex min-w-0 items-start gap-3.5 lg:w-[360px] lg:shrink-0">
            <Mascot state={p.active ? "listening" : "idle"} className="size-11" />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">{p.active ? "Getting Lumi ready…" : "Lumi needs a few things before it can listen"}</h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                {p.active
                  ? `${p.pct}% · ${bytes(p.done)} of ${bytes(p.total)}. You can keep using the dashboard; this runs in the background.`
                  : `About ${bytes(Math.max(0, remainingBytes))} to download, once. Everything then runs on this computer and nothing leaves it. ${bytes(s.disk_free_bytes)} free on this disk.`}
              </p>
              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                {p.active ? (
                  <Button variant="outline" size="sm" icon={<X />} onClick={cancel}>Stop download</Button>
                ) : (
                  <>
                    <Button variant="primary" size="sm" icon={p.failed.length ? <RotateCcw /> : <Download />} loading={busy} onClick={() => install(p.failed.length ? p.remaining.map((c) => String(c.id)) : undefined)}>
                      {p.failed.length ? "Try again" : "Download now"}
                    </Button>
                    <Segmented size="sm" aria-label="Download size" value={chosen} onChange={(v) => setProfile(v as SetupProfile)}
                      options={[{ value: "standard", label: "Standard" }, { value: "light", label: "Light (8 GB computers)" }]} />
                  </>
                )}
              </div>
            </div>
          </div>
          <ul className="grid min-w-0 flex-1 gap-x-8 gap-y-3.5 sm:grid-cols-2">
            {s.components.map((c) => <ComponentRow key={c.id} c={c} />)}
          </ul>
        </div>
      </div>
    </section>
  );
}

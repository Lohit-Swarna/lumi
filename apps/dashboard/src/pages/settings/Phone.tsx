/**
 * Settings › Phone: read past meetings from a phone on the same Wi-Fi (docs/architecture/phone.md).
 * Off by default. Turning it on opens a read-only page for phones; a phone pairs by scanning a QR code.
 */
import { Check, Copy, Lock, RefreshCw, Smartphone, Trash2, WifiOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { SwitchRow } from "../../components/ui/switch";
import { toast } from "../../components/ui/toast";
import { useApi } from "../../hooks/useApi";
import { errorMessage } from "../../lib/api";
import { useEvents } from "../../lib/events";
import { relative } from "../../lib/format";
import { phoneAccessApi, qrPath, type PhonePairingCode, type PhoneStatus } from "../../lib/phoneAccess";
import { copyText } from "../../lib/utils";

export function QrCode({ rows, label }: { rows: string[]; label: string }) {
  const { d, size } = useMemo(() => qrPath(rows), [rows]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="size-[184px] rounded-md bg-white" shapeRendering="crispEdges">
      <path d={d} fill="#111014" />
    </svg>
  );
}

function PairingCard({ code, onNew, onDone }: { code: PhonePairingCode; onNew: () => void; onDone: () => void }) {
  const [left, setLeft] = useState(code.expires_in);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setLeft(code.expires_in);
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [code]);
  const expired = left <= 0;
  return (
    <div className="flex flex-col gap-5 rounded-md border border-line bg-surface-2 p-4 sm:flex-row sm:items-center">
      <div className="relative mx-auto shrink-0 sm:mx-0">
        <QrCode rows={code.qr} label="Pairing code for your phone" />
        {expired && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md bg-surface-1/95 text-center">
            <p className="text-[12.5px] text-muted">This code has expired</p>
            <Button size="sm" variant="primary" icon={<RefreshCw />} onClick={onNew}>New code</Button>
          </div>
        )}
      </div>
      <div className="min-w-0 space-y-2.5 text-[13px]">
        <p className="font-medium text-fg">Scan this with your phone's camera</p>
        <p className="leading-relaxed text-muted">
          Your phone opens your meetings in its browser. The code works once{expired ? "" : <>, for the next <span className="tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span></>}.
          Don't share it: whoever scans it first can read your meetings.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            icon={copied ? <Check /> : <Copy />}
            disabled={expired}
            onClick={async () => {
              await copyText(code.url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy link instead"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone}>Done</Button>
        </div>
      </div>
    </div>
  );
}

export function PhoneSettings() {
  const [code, setCode] = useState<PhonePairingCode | null>(null);
  // While a code is showing, look for the new phone every few seconds (the event below is quicker).
  const status = useApi(() => phoneAccessApi.status(), [], { pollMs: code ? 3000 : undefined });
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [before, setBefore] = useState<string[]>([]);

  // A phone that finishes pairing shows up at once, and the used code goes away.
  const paired = () => {
    setCode(null);
    toast({ title: "Phone paired", description: "It can now read your meetings on this Wi-Fi.", kind: "success" });
  };
  useEvents("*", (e) => {
    if ((e as { type: string }).type === "phone_paired" && code) {
      paired();
      void status.reload();
    }
  });
  const ids = status.data?.devices.map((d) => d.id) ?? [];
  useEffect(() => {
    if (code && ids.some((id) => !before.includes(id))) paired();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(",")]);

  if (status.loading && !status.data) return <div className="space-y-3"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-20 w-full" /></div>;
  if (status.unsupported) return <p className="text-[12.5px] text-muted">This version of Lumi can't show meetings on a phone yet.</p>;
  if (status.error && !status.data) return <ErrorState error={status.error} onRetry={status.reload} title="Couldn't load phone settings" />;
  const s = status.data as PhoneStatus;

  const apply = (next: PhoneStatus) => status.setData(next);
  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      apply(await phoneAccessApi.setEnabled(on));
      if (!on) setCode(null);
    } catch (e) {
      toast({ title: on ? "Couldn't turn it on" : "Couldn't turn it off", description: errorMessage(e), kind: "error" });
    } finally {
      setBusy(false);
    }
  };
  const newCode = async () => {
    setBusy(true);
    try {
      setBefore(s.devices.map((d) => d.id));
      setCode(await phoneAccessApi.pair());
    } catch (e) {
      toast({ title: "Couldn't make a code", description: errorMessage(e), kind: "error" });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    try {
      apply(await phoneAccessApi.remove(id));
      toast({ title: "Phone removed", description: "It can't read your meetings anymore." });
    } catch (e) {
      toast({ title: "Couldn't remove it", description: errorMessage(e), kind: "error" });
    }
  };

  if (!s.available) return <p className="text-[12.5px] leading-relaxed text-muted">{s.reason}</p>;

  return (
    <div className="space-y-5">
      <SwitchRow
        label="Read meetings on my phone"
        hint="Notes, action items and transcripts open in your phone's browser when it's on the same Wi-Fi as this computer. Read-only; nothing is stored on a server."
        checked={s.enabled}
        onCheckedChange={toggle}
        disabled={busy}
      />

      {s.enabled && (
        <>
          {s.error ? (
            <p className="flex items-start gap-2 rounded-sm border border-bad/30 bg-[color-mix(in_oklab,var(--mm-red)_8%,transparent)] px-3 py-2 text-[12.5px] text-bad">{s.error}</p>
          ) : !s.urls.length ? (
            <p className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted"><WifiOff className="mt-0.5 size-3.5 shrink-0" />This computer isn't on a network a phone can reach. Connect it to Wi-Fi to pair a phone.</p>
          ) : !s.page_ready ? (
            <p className="text-[12.5px] text-warn">The phone page is missing from this build of Lumi.</p>
          ) : code ? (
            <PairingCard code={code} onNew={newCode} onDone={() => setCode(null)} />
          ) : (
            <Button variant="primary" icon={<Smartphone />} loading={busy} onClick={newCode}>{s.devices.length ? "Pair another phone" : "Pair a phone"}</Button>
          )}

          {!!s.devices.length && (
            <div>
              <div className="mb-2 text-[12.5px] font-medium">Paired phones</div>
              <ul className="divide-y divide-line rounded-sm border border-line">
                {s.devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
                    <Smartphone className="size-4 shrink-0 text-muted" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] text-fg">{d.name}</div>
                      <div className="text-[12px] text-muted">Paired {relative(d.paired_at)}{d.last_seen ? ` · last read ${relative(d.last_seen)}` : ""}</div>
                    </div>
                    <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => remove(d.id)} aria-label={`Remove ${d.name}`}>Remove</Button>
                  </li>
                ))}
              </ul>
              {s.devices.length > 1 && (
                <Button size="sm" variant="ghost" className="mt-2" onClick={() => setConfirmAll(true)}>Remove all phones</Button>
              )}
            </div>
          )}

          <p className="flex items-start gap-2 text-[12px] leading-relaxed text-muted">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              Everything between this computer and a paired phone is encrypted for that phone only, so others on the Wi-Fi can't read it.
              Your computer may ask whether Lumi can accept connections on private networks: choose Allow. {s.urls[0] && <>Phones connect to <Badge className="font-mono">{s.urls[0].replace(/^http:\/\//, "").replace(/\/$/, "")}</Badge>.</>}
            </span>
          </p>
        </>
      )}

      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Remove all phones?"
        description="Every paired phone stops reading your meetings. You can pair them again with a new code."
        confirmLabel="Remove all"
        danger
        onConfirm={async () => {
          apply(await phoneAccessApi.removeAll());
          setConfirmAll(false);
        }}
      />
    </div>
  );
}

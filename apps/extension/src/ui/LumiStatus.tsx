import { ArrowUpRight, Download, RefreshCw } from "lucide-react";
import { Button, Dot, ICON_SM, Spinner } from "./components";
import { accountLabel, GET_LUMI_URL } from "../shared/pairing";
import type { LumiStatus as Status } from "./hooks";

export function openGetLumi(): void {
  void chrome.tabs.create({ url: GET_LUMI_URL });
}

/**
 * "Connected to Lumi" / "Lumi is starting…" / "Open Lumi on this computer" (+ Get Lumi when the app is not
 * installed), and "Signed in as <name>" from the pairing. No settings to type.
 */
export function LumiStatusLine({ lumi, compact = false }: { lumi: Status; compact?: boolean }) {
  const { pairing, team, link, busy, refresh } = lumi;
  const who = team ? "" : accountLabel(pairing.account);
  const missing = !team && pairing.status === "missing";
  const closed = !team && pairing.status === "closed";
  return (
    <div className="min-w-0" aria-live="polite">
      <div className="flex items-center gap-1.5 text-[12px] text-fg">
        {busy || pairing.status === "starting" ? <Spinner size={11} /> : <Dot tone={link.tone} />}
        <span className="truncate">{link.text}</span>
      </div>
      {who && pairing.status === "paired" && <div className="mt-0.5 truncate text-[11.5px] text-muted">Signed in as {who}</div>}
      {(missing || closed) && (
        <div className={compact ? "mt-2 flex flex-wrap gap-1.5" : "mt-2.5 flex flex-wrap gap-2"}>
          {missing ? (
            <Button size="sm" variant="primary" onClick={openGetLumi}>
              <Download {...ICON_SM} size={13} />
              Get Lumi
              <ArrowUpRight size={12} strokeWidth={1.75} />
            </Button>
          ) : null}
          <Button size="sm" onClick={() => refresh(true)} disabled={busy}>
            {busy ? <Spinner size={11} /> : <RefreshCw {...ICON_SM} size={12} />}
            Try again
          </Button>
        </div>
      )}
      {(missing || closed) && !compact && (
        <p className="mt-2 text-[11.5px] leading-[1.45] text-muted">
          {missing ? "Lumi isn't on this computer yet. Get it, open it once, and this connects by itself." : "Open the Lumi app. This connects by itself once it's running."}
        </p>
      )}
    </div>
  );
}

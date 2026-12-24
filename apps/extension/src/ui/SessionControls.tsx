import { useEffect, useState } from "react";
import { ArrowUpRight, Mic, Play, Radio, Square, TriangleAlert } from "lucide-react";
import { Banner, Button, Checkbox, Dot, ICON, ICON_SM, LevelMeter, Spinner, cx } from "./components";
import { formatElapsed, useTick, type LumiStatus } from "./hooks";
import { openGetLumi } from "./LumiStatus";
import { sendToWorker } from "../shared/messages";
import { CONSENT_KEY, isActive, isMeetPageUrl, meetingCodeFromUrl, type MeetState, type SessionState } from "../shared/state";
import type { Settings } from "../shared/settings";

export function openSettings(): void {
  void chrome.runtime.openOptionsPage();
}

function useConsented(): Record<string, boolean> {
  const [v, setV] = useState<Record<string, boolean>>({});
  useEffect(() => {
    void chrome.storage.session.get(CONSENT_KEY).then((g) => setV((g[CONSENT_KEY] as Record<string, boolean>) ?? {}));
    const on = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && c[CONSENT_KEY]) setV((c[CONSENT_KEY].newValue as Record<string, boolean>) ?? {});
    };
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, []);
  return v;
}

export function connLabel(s: SessionState): { tone: "ok" | "warn" | "bad"; text: string } {
  if (s.status === "starting") return { tone: "warn", text: "Starting" };
  if (s.status === "stopping") return { tone: "warn", text: "Finishing summary" };
  switch (s.conn) {
    case "open":
      return { tone: "ok", text: "Connected" };
    case "connecting":
      return { tone: "warn", text: "Connecting" };
    case "reconnecting":
      return s.backendDown
        ? { tone: "bad", text: "Lumi isn't answering, trying again" }
        : { tone: "warn", text: `Reconnecting${s.reconnectAttempt > 1 ? ` (attempt ${s.reconnectAttempt})` : ""}` };
    default:
      return { tone: "bad", text: "Disconnected" };
  }
}

export function SessionControls({
  tab,
  meet,
  session,
  settings,
  lumi,
  compact = false,
}: {
  tab: chrome.tabs.Tab | null;
  meet: MeetState | undefined;
  session: SessionState;
  settings: Settings;
  lumi?: LumiStatus;
  compact?: boolean;
}) {
  const team = !!settings.backendUrl;
  const consented = useConsented();
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; kind?: string } | null>(null);
  const now = useTick(1000, isActive(session));

  const tabId = tab?.id ?? null;
  const code = meet?.meetingCode ?? (tab?.url ? meetingCodeFromUrl(tab.url) : null);
  const onMeet = isMeetPageUrl(tab?.url);
  const thisTab = tabId !== null && session.tabId === tabId;
  const alreadyConsented = !!code && !!consented[code];

  useEffect(() => setError(null), [tabId]);

  async function start() {
    if (tabId === null) return;
    setBusy(true);
    setError(null);
    try {
      const reply = await sendToWorker({ target: "sw", kind: "session/start", tabId, consent: agree || alreadyConsented });
      if (!reply?.ok) setError({ message: reply?.error ?? "Could not start", kind: reply?.errorKind });
    } catch (e) {
      setError({ message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    try {
      await sendToWorker({ target: "sw", kind: "session/stop" });
    } finally {
      setBusy(false);
    }
  }

  // ---------------------------------------------------------- live
  if (isActive(session)) {
    const c = connLabel(session);
    const elapsed = session.startedAt ? formatElapsed(now - session.startedAt) : "0:00";
    return (
      <div className="space-y-2.5">
        <div className="rounded-md border border-bad/20 bg-bad/[0.06] px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="relative inline-flex h-2 w-2">
                <span className={cx("h-2 w-2 rounded-full bg-bad", session.status === "live" && "mm-rec-dot")} />
              </span>
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="text-[13px] font-semibold tracking-[0.01em] text-fg">
                    {session.status === "stopping" ? "Stopping" : session.status === "starting" ? "Starting" : "Transcribing"}
                  </span>
                  <span className="font-mono text-[11.5px] tabular-nums text-muted">{elapsed}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted">
                  <Dot tone={c.tone} />
                  <span className="truncate">{c.text}</span>
                  {!thisTab && <span className="text-faint">· another tab</span>}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {!compact && session.status === "live" && <LevelMeter level={session.level} />}
              <Button variant="danger" size="sm" onClick={stop} disabled={busy || session.status === "stopping"} aria-label="Stop transcription">
                {session.status === "stopping" ? <Spinner size={12} /> : <Square size={11} strokeWidth={2.25} fill="currentColor" />}
                Stop
              </Button>
            </div>
          </div>
          {session.includeMic && !session.micError && session.status === "live" && (
            <div className="mt-2 flex items-center gap-1.5 text-[11.5px] text-muted">
              <Mic {...ICON_SM} /> Your microphone is included
            </div>
          )}
        </div>
        {session.micError && (
          <Banner tone="warn" title="Microphone not included">
            {session.micError}{" "}
            <button className="text-violet underline-offset-2 hover:underline" onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") })}>
              Grant access
            </button>
          </Banner>
        )}
        {session.backendDown && (
          <Banner tone="bad" title={team ? "Your team's Lumi isn't answering" : "Open Lumi on this computer"}>
            Lumi keeps the last few seconds of audio and keeps trying.
          </Banner>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------- idle / ended / error
  const err = error ?? (session.status === "error" && session.error ? { message: session.error.message, kind: session.error.kind } : null);
  const errBanner = err && (
    <Banner
      tone="bad"
      title={
        err.kind === "auth"
          ? "Lumi didn't let this browser in"
          : err.kind === "backend_down"
            ? team
              ? "Your team's Lumi isn't answering"
              : "Open Lumi on this computer"
            : err.kind === "capture"
              ? "Tab audio could not be captured"
              : err.kind === "consent"
                ? "Confirmation needed"
                : "Could not start"
      }
      action={
        team && (err.kind === "auth" || err.kind === "backend_down" || err.kind === "permission") ? (
          <Button size="sm" onClick={openSettings}>
            Settings
          </Button>
        ) : !team && err.kind === "backend_down" && lumi?.pairing.status === "missing" ? (
          <Button size="sm" onClick={openGetLumi}>
            Get Lumi
          </Button>
        ) : !team && (err.kind === "backend_down" || err.kind === "auth") && lumi ? (
          <Button size="sm" onClick={() => lumi.refresh(true)}>
            Try again
          </Button>
        ) : undefined
      }
    >
      {err.kind === "auth"
        ? team
          ? "Check the access code in Settings > For IT teams."
          : "Open Lumi on this computer, then try again."
        : err.kind === "backend_down"
          ? team
            ? "Check that your team's Lumi is running, or ask your IT team."
            : "Start the Lumi app. The extension connects by itself once it's open."
          : err.message}
    </Banner>
  );

  if (!onMeet || !code) {
    return (
      <div className="space-y-2.5">
        {errBanner}
        <div className="rounded-md border border-dashed border-line-strong px-3 py-3 text-[12.5px] leading-[1.5] text-muted">
          Open a meeting on <span className="text-fg">meet.google.com</span> in this tab to start. Lumi works inside your own Meet tab.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {errBanner}
      {!meet?.inCall && (
        <div className="flex items-start gap-2 text-[12px] leading-[1.45] text-warn">
          <TriangleAlert {...ICON_SM} className="mt-[2px] shrink-0" />
          <span>Lumi does not see the call controls yet. Join the call first; if you are already in it, you can still start.</span>
        </div>
      )}
      <div className="rounded-md border border-line bg-surface-1 p-3">
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-fg">
          <Radio {...ICON_SM} className="text-violet" />
          Transcribe this meeting
        </div>
        <p className="mt-1.5 text-[12px] leading-[1.5] text-muted">
          The audio of this meeting tab goes to {team ? "your team's Lumi" : "Lumi on this computer"} and is turned into text
          there{settings.includeMic ? ", together with your microphone" : ""}. Tell participants before you start.
        </p>
        <div className="mt-3">
          {alreadyConsented ? (
            <div className="flex items-start gap-2 text-[12px] leading-[1.45] text-muted">
              <span className="mt-[6px] inline-flex">
                <Dot tone="ok" />
              </span>
              <span>You confirmed participants were told for this meeting.</span>
            </div>
          ) : (
            <Checkbox checked={agree} onChange={setAgree}>
              I have told participants this meeting is transcribed
            </Checkbox>
          )}
        </div>
        <Button
          variant="primary"
          size="lg"
          className="mt-3 w-full"
          disabled={busy || !(agree || alreadyConsented)}
          onClick={start}
        >
          {busy ? <Spinner size={13} /> : <Play size={13} strokeWidth={2} fill="currentColor" />}
          Start transcription
        </Button>
      </div>
      {session.status === "error" && session.dashboardLink && (
        <a className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg" href={session.dashboardLink} target="_blank" rel="noreferrer">
          Open the meeting page <ArrowUpRight {...ICON} size={12} />
        </a>
      )}
    </div>
  );
}

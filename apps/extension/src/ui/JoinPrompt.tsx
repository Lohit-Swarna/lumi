import { useEffect, useState } from "react";
import { Banner, Button, Checkbox, Dot, Logo, Spinner } from "./components";
import { useTick } from "./hooks";
import { sendToWorker } from "../shared/messages";
import { isPromptLive, promptCopy, type JoinPrompt as Prompt } from "../shared/companion";
import { CONSENT_KEY } from "../shared/state";

function useConsentedFor(code: string): boolean {
  const [v, setV] = useState(false);
  useEffect(() => {
    void chrome.storage.session.get(CONSENT_KEY).then((g) => setV(!!(g[CONSENT_KEY] as Record<string, boolean> | undefined)?.[code]));
    const on = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && c[CONSENT_KEY]) setV(!!(c[CONSENT_KEY].newValue as Record<string, boolean> | undefined)?.[code]);
    };
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, [code]);
  return v;
}

/**
 * Lumi's "Hey, can I join in?" for this Meet tab, shown in the popup and the side panel when the backend
 * decided to ask (or to join, but consent for this meeting is still missing) and the desktop app did not
 * answer. Join starts the usual capture flow; consent is always ticked by the user, never for them.
 */
export function JoinPrompt({ prompt, compact = false }: { prompt: Prompt; compact?: boolean }) {
  const consented = useConsentedFor(prompt.meetingCode);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState<"join" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useTick(1000);
  const copy = promptCopy(prompt);

  // Someone may have answered in the desktop app or the dashboard meanwhile.
  useEffect(() => {
    void sendToWorker({ target: "sw", kind: "prompt/refresh", tabId: prompt.tabId }).catch(() => undefined);
  }, [prompt.tabId, prompt.detectionId]);

  if (!isPromptLive(prompt, now)) return null;
  const secondsLeft = Math.max(0, Math.round((prompt.expiresAt - now) / 1000));

  async function answer(action: "join" | "decline") {
    setBusy(action);
    setError(null);
    try {
      const r = await sendToWorker({ target: "sw", kind: "prompt/answer", tabId: prompt.tabId, action, consent: agree || consented });
      if (!r?.ok && r?.errorKind !== "capture") setError(r?.error ?? "Could not start");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Lumi is asking to join" className="rounded-md border border-violet/35 bg-violet-soft p-3">
      <div className="flex items-start gap-3">
        <Logo size={compact ? 34 : 38} asking />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold tracking-[-0.01em] text-fg">{copy.title}</div>
          <div className="mt-0.5 truncate text-[12px] text-muted">
            {prompt.title ? <span className="text-fg/90" data-meeting-content>{prompt.title}</span> : "This Google Meet call"}
            {secondsLeft < 120 && <span className="tabular-nums text-faint"> · {secondsLeft} s</span>}
          </div>
        </div>
      </div>
      <p className="mt-2 text-[12px] leading-[1.5] text-muted">{prompt.note ?? copy.body}</p>
      <div className="mt-2.5">
        {consented ? (
          <div className="flex items-start gap-2 text-[12px] leading-[1.45] text-muted">
            <span className="mt-[6px] inline-flex"><Dot tone="ok" /></span>
            <span>You confirmed participants were told for this meeting.</span>
          </div>
        ) : (
          <Checkbox checked={agree} onChange={setAgree}>I have told participants this meeting is transcribed</Checkbox>
        )}
      </div>
      {error && <div className="mt-2"><Banner tone="bad" title="Could not join">{error}</Banner></div>}
      <div className="mt-3 flex gap-2">
        <Button variant="primary" size={compact ? "md" : "lg"} className="flex-1" disabled={!!busy || !(agree || consented)} onClick={() => void answer("join")}>
          {busy === "join" && <Spinner size={13} />}
          {copy.join}
        </Button>
        <Button size={compact ? "md" : "lg"} disabled={!!busy} onClick={() => void answer("decline")}>
          Not now
        </Button>
      </div>
      {prompt.reason && <div className="mt-2 text-[11px] text-faint">{prompt.reason}</div>}
    </section>
  );
}
